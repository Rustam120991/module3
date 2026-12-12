# scripts/revenue_last_month.py
from pathlib import Path
import pandas as pd

BASE = Path(__file__).resolve().parents[1]
df = pd.read_csv(BASE / "sales.csv", parse_dates=["date"])

month = df["date"].max().to_period("M")
last = df[df["date"].dt.to_period("M") == month]

result = (
    last.groupby("city", as_index=False)
        .agg(revenue=("revenue", "sum"), qty=("qty", "sum"), rows=("revenue", "size"))
        .sort_values("revenue", ascending=False)
)

print(f"Месяц: {month} ({last['date'].min():%Y-%m-%d} … {last['date'].max():%Y-%m-%d})")
print(result.to_string(index=False))
print(f"\nИтого: {last['revenue'].sum():,} | qty: {last['qty'].sum():,} | строк: {len(last)}")
