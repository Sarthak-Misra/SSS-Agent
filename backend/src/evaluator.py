import json

with open("../data/test_cases.json") as f:
    test_cases = json.load(f)

with open("../data/sample_traces.json") as f:
    traces = json.load(f)

for test in test_cases:

    trace = next(
        t for t in traces
        if t["id"] == test["id"]
    )

    actual_tool = trace["trace"][0]["tool"]
    expected_tool = test["expected_tool"]

    if actual_tool != expected_tool:
        print(f"{test['id']} FAILED")
        print("Failure: tool_misuse")
    else:
        print(f"{test['id']} PASSED")