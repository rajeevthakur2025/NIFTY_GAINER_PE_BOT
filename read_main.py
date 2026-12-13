with open('src/main.py', 'r') as f:
    lines = f.readlines()

# Find backtest function
for i, line in enumerate(lines):
    if 'def backtest(' in line:
        print(f"FOUND at line {i+1}")
        # Print context
        start = max(0, i-15)
        end = min(len(lines), i+30)
        for j in range(start, end):
            print(f"{j+1}: {lines[j].rstrip()}")
        break