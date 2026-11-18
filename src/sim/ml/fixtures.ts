/** A typical training script, as the ML missions ship it (tests use it too). */
export const TRAIN_PY = `import json
import os

import joblib
import mlflow
import mlflow.sklearn
import pandas as pd
import yaml
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import train_test_split

params = yaml.safe_load(open("params.yaml"))["train"]

df = pd.read_csv("data/churn.csv")
X = df.drop(columns=["customer_id", "churned"])
y = df["churned"]
X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.25, random_state=42)

mlflow.set_experiment("churn")
with mlflow.start_run():
    model = LogisticRegression(C=params["C"], max_iter=params["max_iter"])
    model.fit(X_train, y_train)
    pred = model.predict(X_test)
    acc = accuracy_score(y_test, pred)
    f1 = f1_score(y_test, pred)

    mlflow.log_params(params)
    mlflow.log_metrics({"accuracy": acc, "f1": f1})
    mlflow.sklearn.log_model(model, "model", registered_model_name="churn")

    os.makedirs("models", exist_ok=True)
    joblib.dump(model, "models/model.pkl")
    json.dump({"accuracy": acc, "f1": f1}, open("metrics.json", "w"))
    print(f"accuracy={acc:.4f} f1={f1:.4f}")
`;

export const PARAMS_YAML = `train:
  C: 1.0
  max_iter: 200
`;

/** A drift check, as teams run it on a schedule: KS test per feature, training data vs production. */
export const DRIFT_PY = `import json
import sys

import pandas as pd
from scipy.stats import ks_2samp

reference = pd.read_csv(sys.argv[1]).drop(columns=["customer_id", "churned"])
current = pd.read_csv(sys.argv[2]).drop(columns=["customer_id", "churned"])

report = {}
drifted = 0
total = len(reference.columns)
for col in reference.columns:
    stat, p = ks_2samp(reference[col], current[col])
    status = "DRIFT" if p < 0.05 else "ok"
    drifted += status == "DRIFT"
    report[col] = {"ks": stat, "p_value": p, "drift": bool(p < 0.05)}
    print(f"{col:<16} KS={stat:.3f} p={p:.4f} {status}")

print(f"{drifted} of {total} features drifted")
json.dump(report, open("drift_report.json", "w"), indent=2)
sys.exit(1 if drifted else 0)
`;
