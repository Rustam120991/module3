# scripts/revenue_by_month.py
from pathlib import Path
import pandas as pd

BASE = Path(__file__).resolve().parents[1]
df = pd.read_csv(BASE / "sales.csv", parse_dates=["date"])
df["month"] = df["date"].dt.strftime("%Y-%m")

result = (
    df.groupby("month", as_index=False)
      .agg(revenue=("revenue", "sum"), qty=("qty", "sum"), rows=("revenue", "size"))
      .assign(
          share_pct=lambda d: (d["revenue"] / d["revenue"].sum() * 100).round(1),
          mom_pct=lambda d: (d["revenue"].pct_change() * 100).round(1),
          bar_pct=lambda d: (d["revenue"] / d["revenue"].max() * 100).round(0).astype(int),
      )
      .sort_values("month")
)

print(result.to_string(index=False))

first = result.iloc[0]
last = result.iloc[-1]
mx = result.loc[result["revenue"].idxmax()]
mn = result.loc[result["revenue"].idxmin()]
growth = (last["revenue"] / first["revenue"] - 1) * 100

print(
    f"\nПериод: {df['date'].min():%Y-%m-%d} .. {df['date'].max():%Y-%m-%d} "
    f"| месяцев: {result['month'].nunique()}"
)
print(
    f"Итого: revenue={df['revenue'].sum():,} | qty={df['qty'].sum():,} "
    f"| строк: {len(df)}"
)
print(f"Среднее за месяц: revenue={round(result['revenue'].mean()):,}")
print(
    f"Первый месяц {first['month']}: revenue={first['revenue']:,}"
)
print(
    f"Последний месяц {last['month']}: revenue={last['revenue']:,} "
    f"| изменение к первому: {growth:+.1f}%"
)
print(f"Макс. месяц {mx['month']}: revenue={mx['revenue']:,}")
print(f"Мин. месяц {mn['month']}: revenue={mn['revenue']:,}")
