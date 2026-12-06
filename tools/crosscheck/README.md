# 交叉驗證腳本（選用）

用獨立的求解器檢查本計算器的答案，需要 Python 3、`pip install scipy numpy networkx`。
網頁本身不需要這些套件。

| 指令 | 檢查內容 |
|---|---|
| `python lp_fuzz.py 1 1000` | 隨機 LP 與 scipy（HiGHS）比較：狀態、最佳值、可行性、影子價格（用右端值微調後的斜率驗證）、目標係數範圍 |
| `python alt_ip.py 1 alt` | 「多重最佳解」判斷是否正確（在最佳面上求每個變數的最大／最小值） |
| `python alt_ip.py 1 ip` | 整數／0-1 規劃與 scipy `milp` 比較 |
| `python gp_fuzz.py 1` | 優先順序目標規劃：逐層用 scipy 求解，比對每一層的最佳值 |

第一個參數是亂數種子，第二個是題數。全部一致時會印出 `ALL MATCH` 或 `mismatches 0`。
