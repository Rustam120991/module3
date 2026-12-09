# scripts/revenue_by_city.py
from pathlib import Path
import pandas as pd

BASE = Path(__file__).resolve().parents[1]
df = pd.read_csv(BASE / "module3" / "sales.csv", parse_dates=["date"])

result = (
    df.groupby("city", as_index=False)
      .agg(revenue=("revenue", "sum"), qty=("qty", "sum"), rows=("revenue", "size"))
      .assign(
          avg_price=lambda d: (d["revenue"] / d["qty"]).round(2),
          share_pct=lambda d: (d["revenue"] / d["revenue"].sum() * 100).round(1),
      )
      .sort_values("revenue", ascending=False)
)

print(result.to_string(index=False))
print(f"\nИтого: {df['revenue'].sum():,} | qty: {df['qty'].sum():,} | строк: {len(df)}")
