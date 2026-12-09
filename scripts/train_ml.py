# ML-модель загрузки школ: градиентный бустинг и случайный лес на признаках окружения школы.
# Цель: загрузка = ученики / проектная мощность (паспорт my.edu.kz).
# Проверка: повторная 5-кратная кросс-валидация + «оставь один район» (модель не видела район вовсе).
# Запуск: python scripts/train_ml.py   (после node scripts/ml_features.js) → data/ml.js
import json, os, datetime
import numpy as np
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.model_selection import RepeatedKFold, LeaveOneGroupOut
from sklearn.inspection import permutation_importance
from sklearn.metrics import mean_absolute_error, r2_score
from scipy.stats import spearmanr
from sklearn.pipeline import make_pipeline
from sklearn.impute import SimpleImputer

ROOT = os.path.join(os.path.dirname(__file__), "..")
rows = json.load(open(os.path.join(os.path.dirname(__file__), ".cache_osm", "ml_features.json"), encoding="utf-8"))
T = [r for r in rows if r["has_target"]]
F = list(T[0]["f"].keys())
X = np.array([[r["f"][k] if r["f"][k] is not None else np.nan for k in F] for r in T], dtype=float)
y = np.array([r["load"] for r in T])
g = np.array([r["d"] for r in T])
SEED = 42

def models():
    return {
        "gbr": make_pipeline(SimpleImputer(strategy="median"), GradientBoostingRegressor(n_estimators=300, learning_rate=0.03, max_depth=3, subsample=0.8, min_samples_leaf=5, loss="absolute_error", random_state=SEED)),
        "rf": make_pipeline(SimpleImputer(strategy="median"), RandomForestRegressor(n_estimators=500, min_samples_leaf=3, max_features=0.5, random_state=SEED, n_jobs=-1)),
    }

def evaluate(splitter, groups=None, importance=False):
    res = {k: [] for k in ["gbr", "rf", "city", "district"]}
    oof = {k: [[] for _ in range(len(y))] for k in ["gbr", "rf"]}
    imp = []
    for tr, te in splitter.split(X, y, groups):
        res["city"].append((y[te], np.full(len(te), y[tr].mean())))
        dm = {d: y[tr][g[tr] == d].mean() for d in set(g[tr])}
        res["district"].append((y[te], np.array([dm.get(d, y[tr].mean()) for d in g[te]])))
        for k, m in models().items():
            m.fit(X[tr], y[tr]); p = m.predict(X[te])
            res[k].append((y[te], p))
            for i, v in zip(te, p): oof[k][i].append(v)
            if importance and k == "gbr":
                pi = permutation_importance(m, X[te], y[te], scoring="neg_mean_absolute_error", n_repeats=5, random_state=SEED)
                imp.append(pi.importances_mean)
    out = {}
    for k, parts in res.items():
        yt = np.concatenate([a for a, _ in parts]); yp = np.concatenate([b for _, b in parts])
        out[k] = {"mae": round(float(mean_absolute_error(yt, yp)) * 100, 1), "r2": round(float(r2_score(yt, yp)), 3),
                  "spearman": round(float(spearmanr(yt, yp).statistic), 3)}
    return out, oof, (np.mean(imp, axis=0) if imp else None)

rkf = RepeatedKFold(n_splits=5, n_repeats=10, random_state=SEED)
cv, oof, imp = evaluate(rkf, importance=True)
lodo, _, _ = evaluate(LeaveOneGroupOut(), g)
for name, r in [("5-fold x10", cv), ("leave-one-district-out", lodo)]:
    print(name, json.dumps(r, ensure_ascii=False))

order = np.argsort(-imp)
importance = []
for i in order:
    rho = spearmanr(X[:, i], y, nan_policy="omit").statistic
    importance.append({"f": F[i], "imp": round(float(imp[i]) * 100, 2), "dir": "+" if rho > 0.05 else "−" if rho < -0.05 else "≈", "rho": round(float(rho), 2)})
    print(f"{imp[i]*100:6.2f} п.п.  rho={rho:+.2f}  {F[i]}")

best = "gbr" if cv["gbr"]["mae"] <= cv["rf"]["mae"] else "rf"
pred = {}
for i, r in enumerate(T):
    v = float(np.mean(oof[best][i]))
    pred[str(r["id"] or ("n" + str(r["num"])))] = {"p": round(v, 3), "a": round(float(y[i]), 3)}

out = {
    "built": datetime.date.today().isoformat(), "n": int(len(y)), "target": "загрузка смен = ученики / (проектная мощность × число смен)",
    "features": F, "best": best, "cv": cv, "lodo": lodo, "importance": importance, "pred": pred,
    "y_mean": round(float(y.mean()), 3), "y_median": round(float(np.median(y)), 3),
}
with open(os.path.join(ROOT, "data", "ml.js"), "w", encoding="utf-8") as f:
    f.write("// ML-модель загрузки школ (scripts/train_ml.py): кросс-валидация, важность признаков, прогнозы вне выборки\nwindow.ML = " + json.dumps(out, ensure_ascii=False) + ";\n")
print("best:", best, "→ data/ml.js")
