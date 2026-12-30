# Shareable strategy files

In **Strategy Lab → Build strategy**, use **Export strategy** to save an editable JSON rule file or **Import strategy** to load one. Review the loaded rules and choose the target instrument, dates, capital, fee, and slippage in the builder. The file contains the strategy name and conditions. Instruments, simulation settings and results, API keys, and portfolio data stay local.

The root object has `schemaVersion` set to `1` and a `strategy` object containing `name`, `entry`, and `exit`. See the [daily breakout example](../examples/strategies/daily-breakout.strategy.json).

- Each rule group includes `mode` set to `all` or `any` and a `rules` array with one to six entries.
- Each condition includes `indicator`, `comparison`, `period` and `threshold`. The period is an integer from 2 through 250 daily bars.
- Comparisons are `above`, `below`, `crosses_above`, and `crosses_below`. A cross compares the preceding and current observations.
- Indicators are `sma`, `ema`, `prior_high`, `prior_low`, `rsi`, and `return_pct`. Price comparisons use a threshold of zero because they compare close directly with the indicator. RSI accepts thresholds from 0 to 100. Return thresholds range from −100% to +1,000%.
- Strategy names are at most 80 characters. Files are UTF-8 and at most 64 KB. Unknown fields and unsupported schema versions are rejected.

The current simulator uses one long position at a time and evaluates conditions at the close. Orders fill at the next available open in the selected range. Sharing rules preserves the setup so another contributor can reproduce your run with the same input data and simulation settings.
