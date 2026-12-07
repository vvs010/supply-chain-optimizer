/* Starter models for the DataCo Smart Supply Chain dataset. Every cost figure below is an ASSUMPTION
   (the dataset has no shipping or fixed costs) and is labelled as such in the Assumptions step. */
(function (root) {
  const validOrders = 'Order_Status != "CANCELED" and Order_Status != "SUSPECTED_FRAUD"';
  const T = [
    {
      id: 'ship-mode',
      title: 'Shipping-mode mix',
      blurb: 'Decide how many units each region ships by Standard, Second, First Class or Same Day. Minimise shipping cost plus a penalty for late deliveries, while meeting every region’s demand.',
      prep: {
        filter: validOrders,
        groupBy: ['Order_Region', 'Shipping_Mode'],
        aggs: [
          { name: 'units', fn: 'sum', col: 'Order_Item_Quantity' },
          { name: 'late_rate', fn: 'mean', col: 'Late_delivery_risk' },
          { name: 'avg_days', fn: 'mean', col: 'Days_for_shipping_real' },
          { name: 'profit', fn: 'sum', col: 'Order_Profit_Per_Order' },
        ],
        derived: [{ name: 'cost_per_unit', expr: 'ship_cost[Shipping_Mode]' }],
      },
      params: [
        { name: 'ship_cost', value: '{"Standard Class": 4, "Second Class": 7, "First Class": 10, "Same Day": 15}', note: 'Shipping cost per unit by mode, in $. Not in the dataset.' },
        { name: 'late_penalty', value: '20', note: 'Cost of one late unit, in $ (refunds, churn).' },
        { name: 'mode_flex', value: '1.5', note: 'Each mode can carry up to this multiple of its historical volume.' },
        { name: 'max_late_share', value: '0.415', note: 'Highest share of units that may arrive late.' },
      ],
      model: {
        sense: 'min', varType: 'continuous', varLabel: 'Units shipped',
        objective: 'cost_per_unit + late_penalty * late_rate',
        lb: '0', ub: '',
        constraints: [
          { name: 'Meet regional demand', forEach: ['Order_Region'], filter: '', coef: '1', sense: '=', rhs: 'sum(units)' },
          { name: 'Mode capacity', forEach: ['Shipping_Mode'], filter: '', coef: '1', sense: '<=', rhs: 'mode_flex * sum(units)' },
          { name: 'Late-delivery cap', forEach: [], filter: '', coef: 'late_rate', sense: '<=', rhs: 'max_late_share * sum(units)' },
        ],
      },
      compare: 'units',
    },
    {
      id: 'product-mix',
      title: 'Product mix under a budget',
      blurb: 'Plan next period’s units per product category to maximise profit, within a purchasing budget, growth limits and a minimum share for every department.',
      prep: {
        filter: validOrders,
        groupBy: ['Department_Name', 'Category_Name'],
        aggs: [
          { name: 'units', fn: 'sum', col: 'Order_Item_Quantity' },
          { name: 'sales', fn: 'sum', col: 'Sales' },
          { name: 'profit', fn: 'sum', col: 'Order_Profit_Per_Order' },
        ],
        derived: [
          { name: 'unit_profit', expr: 'profit / units' },
          { name: 'unit_cost', expr: '(sales - profit) / units' },
        ],
      },
      params: [
        { name: 'budget_ratio', value: '0.9', note: 'Purchasing budget as a share of last period’s cost of goods.' },
        { name: 'min_keep', value: '0.5', note: 'Every category keeps at least this share of its past units.' },
        { name: 'max_growth', value: '1.3', note: 'No category grows beyond this multiple of its past units.' },
        { name: 'dept_floor', value: '0.8', note: 'Each department keeps at least this share of its past units.' },
      ],
      model: {
        sense: 'max', varType: 'integer', varLabel: 'Units planned',
        objective: 'unit_profit',
        lb: 'ceil(min_keep * units)', ub: 'floor(max_growth * units)',
        constraints: [
          { name: 'Purchasing budget', forEach: [], filter: '', coef: 'unit_cost', sense: '<=', rhs: 'budget_ratio * sum(units * unit_cost)' },
          { name: 'Department floor', forEach: ['Department_Name'], filter: '', coef: '1', sense: '>=', rhs: 'dept_floor * sum(units)' },
        ],
      },
      compare: 'units',
    },
    {
      id: 'region-select',
      title: 'Which regions to serve (yes / no)',
      blurb: 'A binary model: choose the regions worth serving after a fixed cost per region, with a limit on how many regions you run and on the average late-delivery rate.',
      prep: {
        filter: validOrders,
        groupBy: ['Market', 'Order_Region'],
        aggs: [
          { name: 'units', fn: 'sum', col: 'Order_Item_Quantity' },
          { name: 'sales', fn: 'sum', col: 'Sales' },
          { name: 'profit', fn: 'sum', col: 'Order_Profit_Per_Order' },
          { name: 'late_rate', fn: 'mean', col: 'Late_delivery_risk' },
        ],
        derived: [],
      },
      params: [
        { name: 'fixed_cost', value: '60000', note: 'Yearly fixed cost of serving one region (warehouse, staff), in $.' },
        { name: 'max_regions', value: '15', note: 'Most regions the network can run.' },
        { name: 'max_late', value: '0.57', note: 'Highest unit-weighted late-delivery rate across chosen regions.' },
        { name: 'min_sales_share', value: '0.75', note: 'Chosen regions must keep at least this share of total sales.' },
      ],
      model: {
        sense: 'max', varType: 'binary', varLabel: 'Serve (1 = yes)',
        objective: 'profit - fixed_cost',
        lb: '', ub: '',
        constraints: [
          { name: 'Region limit', forEach: [], filter: '', coef: '1', sense: '<=', rhs: 'max_regions' },
          { name: 'Late-rate cap', forEach: [], filter: '', coef: '(late_rate - max_late) * units', sense: '<=', rhs: '0' },
          { name: 'Keep sales', forEach: [], filter: '', coef: 'sales', sense: '>=', rhs: 'min_sales_share * sum(sales)' },
          { name: 'At least one per market', forEach: ['Market'], filter: '', coef: '1', sense: '>=', rhs: '1' },
        ],
      },
      compare: '',
    },
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = T; else root.OPT_TEMPLATES = T;
})(typeof window !== 'undefined' ? window : globalThis);
