# scripts/moscow_categories.py
from pathlib import Path
import pandas as pd

BASE = Path(__file__).resolve().parents[1]
df = pd.read_csv(BASE / "sales.csv", parse_dates=["date"])
df["month"] = df["date"].dt.strftime("%Y-%m")

pivot = df.pivot_table(index="city", columns="category", values="revenue", aggfunc="sum")
moscow = pivot.loc["Москва"]
others_mean = pivot.drop(index="Москва").mean()

result = pd.DataFrame({
    "moscow_revenue": moscow,
    "others_avg": others_mean,
}).assign(
    diff=lambda d: d["moscow_revenue"] - d["others_avg"],
    diff_pct=lambda d: (d["diff"] / d["others_avg"] * 100).round(1),
).reset_index().sort_values("diff")

print("Москва vs среднее остальных 4 городов, по категориям:")
print(result.to_string(index=False))

moscow_total = int(moscow.sum())
others_total_mean = float(pivot.drop(index="Москва").sum(axis=1).mean())
print(
    f"\nМосква итого: revenue={moscow_total:,} | доля={moscow_total / df['revenue'].sum() * 100:.1f}%"
)
print(
    f"Среднее по 4 остальным городам: revenue={round(others_total_mean):,} "
    f"| отставание Москвы: {moscow_total - round(others_total_mean):+,} "
    f"({(moscow_total / others_total_mean - 1) * 100:+.1f}%)"
)

qty_m = df[df["city"] == "Москва"].groupby("category").agg(qty=("qty", "sum"), revenue=("revenue", "sum"))
qty_m = qty_m.assign(avg_price=lambda d: (d["revenue"] / d["qty"]).round(1))
print("\nМосква по категориям: qty и средняя цена (revenue/qty):")
print(qty_m.to_string())

moscow_monthly = (
    df[df["city"] == "Москва"]
      .pivot_table(index="category", columns="month", values="revenue", aggfunc="sum")
)
h1 = moscow_monthly[["2026-01", "2026-02", "2026-03"]].sum(axis=1)
h2 = moscow_monthly[["2026-04", "2026-05", "2026-06"]].sum(axis=1)
dynamics = pd.DataFrame({
    "jan_mar": h1,
    "apr_jun": h2,
    "jun_vs_jan_pct": ((moscow_monthly["2026-06"] / moscow_monthly["2026-01"] - 1) * 100).round(1),
}).assign(
    h2_vs_h1_pct=lambda d: ((d["apr_jun"] / d["jan_mar"] - 1) * 100).round(1)
).sort_values("jun_vs_jan_pct")
print("\nДинамика Москвы по категориям (январь–март vs апрель–июнь; июнь vs январь, %):")
print(dynamics.to_string())

print(
    f"\nПериод: {df['date'].min():%Y-%m-%d} .. {df['date'].max():%Y-%m-%d} "
    f"| Итого: revenue={df['revenue'].sum():,} | qty={df['qty'].sum():,} | строк: {len(df)}"
)
