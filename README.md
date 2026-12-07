# Supply Chain Optimizer

A browser-only optimisation tool for supply chain analytics projects. Upload a CSV, explore it, build your own objective function and constraints, solve with the HiGHS solver, and get written recommendations. There is no server: the data never leaves the browser.

It follows the four stages of a supply chain analytics project:

| Stage | What it does |
|---|---|
| **1 · Data** | Upload any CSV (encoding detected automatically, 100 MB+ files are fine). A data-quality table shows missing %, distinct values and ranges per column, with notes on empty, constant or mostly-missing columns. |
| **2 · Explore** | Headline KPIs (sales, profit and margin, late-delivery %, average delay), a breakdown of any measure by any category, and a histogram of any numeric column, each with a one-line finding. |
| **3 · Optimise** | Shape the data into a model table (filter, group, summarise, calculated fields), declare labelled **assumed inputs**, then write the objective and constraints as formulas. It solves LPs, integer and yes/no (binary) models, and shows binding constraints, shadow prices, a written-out formulation and the LP file. If there is no feasible plan, it names the constraint to loosen. |
| **4 · Recommend** | A written recommendation from each solve: what to change compared with today, the effect on per-unit measures, what limits the plan and what one more unit of each limit is worth, plus caveats. It also has saved **scenarios** and a **sensitivity sweep** over any assumption. |

## Try it

The page opens with a 12,000-row sample of the DataCo dataset and three ready models:

1. **Shipping-mode mix**: minimise shipping cost plus a late-delivery penalty while meeting each region's demand.
2. **Product mix under a budget**: maximise profit by category, in whole units, with a purchasing budget and department floors.
3. **Which regions to serve**: a binary model that picks regions after a fixed cost per region.

Upload the full `DataCoSupplyChainDataset.csv` (180,519 rows) to get real figures. Pick **Blank model** to build a model for any other dataset.

## How a model is written

Each row of the model table is one decision variable `x`.

- **Objective:** Σ over rows of (*your formula*) × x, which you minimise or maximise.
- **Constraint:** for each *group*, Σ over rows where *filter* of (*coefficient*) × x  ≤ / ≥ / =  *right-hand side*.
  - The right-hand side can summarise the group: `sum(units)`, `0.9 * sum(units * unit_cost)`, `count()`.
- **Assumptions** are named numbers or lookup tables, for example `ship_cost = {"Same Day": 15, "Standard Class": 4}`, read as `ship_cost[Shipping_Mode]`.

Formula syntax: `+ - * / ^`, `== != < > <= >=`, `and or not`, `cond ? a : b`, `if()`, `in()`, `contains()`, `abs round floor ceil sqrt log exp min max coalesce`. Column names have spaces and symbols turned into `_`. You can also wrap the original name in backticks, e.g. `` `Order Item Quantity` ``.

Use **Copy model (JSON)** and **Paste a model** to share a model with your team.

## Run it locally

Browsers block a page opened straight from disk from loading `sample.csv`, so serve the folder:

```bash
python3 -m http.server 8080     # then open http://localhost:8080
# or
npm start
```

Uploading your own CSV works even when the page is opened from disk.

## Publish on GitHub Pages

1. Create a new repository on GitHub and upload these files, keeping the `.github` folder.
2. In the repository, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Push to `main`, or re-run the workflow under **Actions**. The workflow runs the tests, then publishes the site at `https://<your-username>.github.io/<repo-name>/`.

Don't commit the full 95 MB dataset; `.gitignore` already excludes it. Users upload it in the browser instead.

## Tests

```bash
npm install
npm test
```

The tests check the formula language and solve all three templates on the sample, verifying that every constraint holds.

## Tech stack

- Plain HTML, CSS and JavaScript, with no framework and no build step.
- [HiGHS](https://highs.dev) 1.16 compiled to WebAssembly (the `highs` npm package, loaded from jsDelivr) for LP and MIP. If the browser blocks WebAssembly, the page falls back to `javascript-lp-solver`.
- [PapaParse](https://www.papaparse.com) 5.4 for streaming CSV parsing.
- `engine.js` holds the formula parser, data preparation, LP builder and result reader, with no `eval`. It also runs in Node, and the tests use it there.

## Files

| File | Purpose |
|---|---|
| `index.html` | The app: layout, styles and UI logic |
| `engine.js` | Formula language, grouping/aggregation, LP-format model builder |
| `templates.js` | The three DataCo starter models |
| `sample.csv` | 12,000-row extract of the DataCo dataset (see licence below) |
| `test/engine.test.js` | Node tests |
| `.github/workflows/deploy.yml` | Test, then deploy to GitHub Pages |

## Data and licences

- Code: MIT, see `LICENSE`.
- `sample.csv` is a random 12,000-row extract (19 of 53 columns, no customer names or addresses) of *DataCo SMART SUPPLY CHAIN FOR BIG DATA ANALYSIS*, by Fabian Constante, Fernando Silva and António Pereira, Mendeley Data V5 (2019), doi:10.17632/8gx2fvg2k6.5. It is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- The cost figures in the templates (shipping cost per mode, late penalty, fixed cost per region and so on) are **assumptions**, not data. The results are teaching scenarios, not actual company savings.
