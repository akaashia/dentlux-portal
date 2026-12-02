"""DentLux project dashboard for lab 14."""

import json
from pathlib import Path

import streamlit as st


ROOT = Path(__file__).resolve().parents[1]
PORTFOLIO = ROOT / "docs" / "portfolio"
REPORTS = ROOT / "reports" / "weekly"


def ranked_initiatives() -> list[dict]:
    items = json.loads((PORTFOLIO / "initiatives.json").read_text(encoding="utf-8"))
    for item in items:
        item["score"] = (item["value"] + item["urgency"] + item["risk"]) / item["size"]
    return sorted(items, key=lambda item: (-item["score"], -item["risk"], item["initiative"]))


def show_flow() -> None:
    reports = {
        p.stem.replace("_", " до "): p
        for p in sorted(REPORTS.glob("*.json"), reverse=True)
    }
    st.subheader("Поток задач")
    if not reports:
        st.info("Снимок GitHub пока отсутствует")
        return
    period = st.selectbox("Период GitHub (правая граница исключается)", reports)
    facts = json.loads(reports[period].read_text(encoding="utf-8"))["ids"]
    columns = st.columns(4)
    for column, key, label in zip(columns, ["issues_opened", "issues_closed",
                                            "pulls_merged", "runs_success"],
                                  ["Новые задачи", "Закрытые задачи", "Слитые PR", "Успешный CI"]):
        column.metric(label, len(facts[key]))
    st.caption("Снимок GitHub. Метрики спринтов и DORA требуют событий из трекера и развёртываний.")


def main() -> None:
    st.set_page_config(page_title="DentLux. Управление проектом", layout="wide")
    st.title("DentLux Portal")
    st.caption("Управленческая панель. Учебная сдача 3 декабря 2026 года.")
    health, budget, wip = st.columns(3)
    health.metric("Общий статус", "Жёлтый")
    budget.metric("Трёхлетний TCO по модели", "5 254 000 ₸")
    wip.metric("Лимит инициатив в работе", 2)
    st.caption("Фактические расходы по клинике не подтверждены.")
    show_flow()
    st.subheader("Вехи и зависимости")
    st.table([
        {"Веха": "Сайт и внутренние тесты", "Статус": "Локально проверено"},
        {"Веха": "Материалы защиты", "Статус": "1–15 в оглавлении проекта"},
        {"Веха": "Внешняя приёмка", "Статус": "Нужна другая учебная команда"},
        {"Веха": "Нагрузка и развёртывание", "Статус": "Нужен согласованный стенд"},
    ])
    st.subheader("Приоритеты WSJF")
    st.caption("Учебная оценка инициатив DentLux. Значения не являются оценками клиники.")
    limit = st.slider("Сколько инициатив показать", 3, 10, 10)
    st.dataframe([
        {"Инициатива": i["initiative"], "Ценность": i["value"], "Срочность": i["urgency"],
         "Снижение риска": i["risk"], "Размер": i["size"], "WSJF": round(i["score"], 2)}
        for i in ranked_initiatives()[:limit]
    ], hide_index=True)
    st.subheader("DORA и риски")
    st.write("Для частоты развёртываний, Lead Time for Changes, Change Failure Rate "
             "и Time to Restore в учебной сдаче используется N/A.")
    st.write("Основные риски — внешняя приёмка, готовность стенда и реальные уведомления.")


if __name__ == "__main__":
    main()
