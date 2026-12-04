"""Build a DentLux status report from public GitHub metadata."""

import argparse
from datetime import date, datetime, time, timedelta, timezone
import json
import os
from pathlib import Path
import re
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
REPO = "akaashia/dentlux-portal"
LOCAL_TIME = timezone(timedelta(hours=5))
PROMPT = ROOT / "docs" / "ai" / "status-prompt.md"
METRICS = {
    "issues_opened": "Создано задач",
    "issues_closed": "Закрыто задач",
    "pulls_opened": "Открыто PR",
    "pulls_merged": "Объединено PR",
    "runs_completed": "Завершено запусков CI",
    "runs_success": "Успешных запусков CI",
}


def week() -> tuple[date, date]:
    today = datetime.now(LOCAL_TIME).date()
    monday = today - timedelta(days=today.weekday())
    return monday - timedelta(days=7), monday


def github_rows(endpoint: str, params: dict, key: str | None = None):
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "DentLux-Weekly-Status",
    }
    if token := os.getenv("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    for page in range(1, 101):
        query = urlencode({**params, "per_page": 100, "page": page})
        request = Request(f"https://api.github.com/repos/{REPO}/{endpoint}?{query}",
                          headers=headers)
        with urlopen(request, timeout=20) as response:
            payload = json.load(response)
        rows = payload[key] if key else payload
        yield from rows
        if len(rows) < 100:
            return
    raise RuntimeError(f"GitHub pagination limit reached for {endpoint}")


def collect(start: date, end: date) -> dict:
    lower = datetime.combine(start, time.min, LOCAL_TIME)
    upper = datetime.combine(end, time.min, LOCAL_TIME)

    def within(value: str | None) -> bool:
        return bool(value) and lower <= datetime.fromisoformat(value) < upper

    issues = [i for i in github_rows("issues", {"state": "all"}) if "pull_request" not in i]
    pulls = list(github_rows("pulls", {"state": "all"}))
    utc_days = (lower.astimezone(timezone.utc).date(), upper.astimezone(timezone.utc).date())
    runs = list(github_rows("actions/runs", {"created": f"{utc_days[0]}..{utc_days[1]}"},
                            "workflow_runs"))
    completed = [r for r in runs if within(r["created_at"])
                 and r["status"] == "completed" and datetime.fromisoformat(r["updated_at"]) < upper]
    evidence = {
        "issues_opened": [x["number"] for x in issues if within(x["created_at"])],
        "issues_closed": [x["number"] for x in issues if within(x["closed_at"])],
        "pulls_opened": [x["number"] for x in pulls if within(x["created_at"])],
        "pulls_merged": [x["number"] for x in pulls if within(x["merged_at"])],
        "runs_completed": [x["id"] for x in completed],
        "runs_success": [x["id"] for x in completed if x["conclusion"] == "success"],
    }
    return {
        "repo": REPO,
        "start": start.isoformat(),
        "end_exclusive": end.isoformat(),
        "collected_at": datetime.now(LOCAL_TIME).isoformat(timespec="seconds"),
        "ids": {key: sorted(values) for key, values in evidence.items()},
    }


def model_draft(facts: dict, selected_model: str, template_only: bool) -> tuple[str, str]:
    if template_only:
        return "template", "Черновик сформирован по шаблону."
    if not os.getenv("OPENAI_API_KEY"):
        return "no_key", "Шаблон сформирован. Ключ OpenAI отсутствовал в окружении."
    home = f"https://github.com/{REPO}"
    summary = {
        "start": facts["start"],
        "end_exclusive": facts["end_exclusive"],
        "metrics": {METRICS[key]: len(facts["ids"][key]) for key in METRICS},
        "sources": [f"{home}/issues", f"{home}/pulls", f"{home}/actions"],
    }
    try:
        import openai
    except ImportError:
        return "no_sdk", "Шаблон сформирован. SDK OpenAI отсутствовал."
    try:
        client = openai.OpenAI(timeout=40, max_retries=0)
        reasoning = {"reasoning": {"effort": "low"}} if selected_model.startswith("gpt-5-mini") else {}
        response = client.responses.create(
            model=selected_model,
            instructions=PROMPT.read_text(encoding="utf-8"),
            input=json.dumps(summary, ensure_ascii=False),
            store=False,
            max_output_tokens=2000,
            **reasoning,
        )
    except openai.OpenAIError as error:
        status = getattr(error, "status_code", None)
        return "api_error", f"Шаблон сформирован. Сбой OpenAI API ({status or type(error).__name__})."
    if response.status != "completed" or not response.output_text.strip():
        reason = getattr(response.incomplete_details, "reason", None)
        return "incomplete_response", f"Шаблон сформирован. Ответ GPT не завершён ({reason or response.status})."
    return "gpt_draft", response.output_text.strip()


def report(facts: dict, mode: str, draft: str) -> str:
    home = f"https://github.com/{REPO}"
    lines = [
        f"# DentLux. {facts['start']} — {facts['end_exclusive']}",
        "",
        f"Период GitHub, UTC+5. Правая граница исключается. Снимок получен {facts['collected_at']}.",
        "",
        "| Показатель | Количество | GitHub |",
        "|---|---:|---|",
    ]
    for key, name in METRICS.items():
        if key.startswith("runs"):
            prefix = f"{home}/actions/runs"
        elif key.startswith("pulls"):
            prefix = f"{home}/pull"
        else:
            prefix = f"{home}/issues"
        ids = facts["ids"][key]
        links = ", ".join(f"[{number}]({prefix}/{number})" for number in ids) or "—"
        lines.append(f"| {name} | {len(ids)} | {links} |")
    lines += [
        "",
        "Закрытия отражают текущее поле closed_at. Определить все исторические повторные "
        "закрытия и даты переходов по этому снимку нельзя. CI учтён по дате создания запуска "
        "и завершению до конца периода. Статусы блокировки и просрочки за период не измерены.",
        "",
        f"## {'Черновик GPT для сверки' if mode == 'gpt_draft' else 'Статус подготовки текста'}",
        "",
        draft,
        "",
    ]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=date.fromisoformat)
    parser.add_argument("--end", type=date.fromisoformat, help="Exclusive date in UTC+5")
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--model", default=os.getenv("OPENAI_MODEL", "gpt-5-mini"))
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument("--template-only", action="store_true")
    mode_group.add_argument("--require-ai", action="store_true",
                            help="Fail unless a model-generated draft was saved")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "reports" / "weekly")
    args = parser.parse_args()
    if args.snapshot:
        if args.start or args.end:
            parser.error("Use either --snapshot or explicit dates")
        facts = json.loads(args.snapshot.read_text(encoding="utf-8"))
        if facts["repo"] != REPO or any(
            type(number) is not int for key in METRICS for number in facts["ids"][key]
        ):
            parser.error("Snapshot must contain issue, PR and run IDs for DentLux")
    else:
        if bool(args.start) != bool(args.end):
            parser.error("Supply both --start and --end")
        start, end = (args.start, args.end) if args.start else week()
        if start >= end:
            parser.error("--end must follow --start")
        facts = collect(start, end)
    if not all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", facts[key])
               for key in ("start", "end_exclusive")):
        parser.error("Snapshot dates must be ISO dates")
    mode, draft = model_draft(facts, args.model, args.template_only)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    stem = f"{facts['start']}_{facts['end_exclusive']}"
    (args.output_dir / f"{stem}.json").write_text(
        json.dumps(facts, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (args.output_dir / f"{stem}.md").write_text(report(facts, mode, draft), encoding="utf-8")
    print(f"{stem}: {mode}")
    if args.require_ai and mode != "gpt_draft":
        parser.exit(1, f"No model-generated draft: {mode}. The fallback files were saved.\n")


if __name__ == "__main__":
    main()
