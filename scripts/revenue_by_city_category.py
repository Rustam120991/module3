# scripts/revenue_by_city_category.py
from pathlib import Path
import pandas as pd

BASE = Path(__file__).resolve().parents[1]
df = pd.read_csv(BASE / "sales.csv", parse_dates=["date"])

result = (
    df.groupby(["city", "category"], as_index=False)
      .agg(revenue=("revenue", "sum"), qty=("qty", "sum"), rows=("revenue", "size"))
      .assign(
          avg_price=lambda d: (d["revenue"] / d["qty"]).round(2),
          share_pct=lambda d: (d["revenue"] / d["revenue"].sum() * 100).round(1),
      )
      .sort_values("revenue", ascending=False)
)

print(f"Период: {df['date'].min():%Y-%m-%d} … {df['date'].max():%Y-%m-%d}")
print(result.to_string(index=False))
print(f"\nИтого: {df['revenue'].sum():,} | qty: {df['qty'].sum():,} | строк: {len(df)}")
