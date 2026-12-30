# Provider extension manifests

A manifest configures a daily market-data GET request and a JSON response mapping. It can connect directly to an API or to a gateway that you run. This is a declarative format. Importing and installing the manifest stores its configuration locally. MangQuant makes a request when the user chooses **Fetch & open** or **Refresh**.

In the desktop app, open **Data sources → Extensions**, select a manifest, review the endpoint and request settings, and select **Install extension**. Choose **Use provider**, check the instrument and quote currency, and fetch data. For authenticated feeds, save a key in the provider form before fetching. Keys are scoped to the extension and endpoint in the OS credential store.

The [Bitstamp example](../examples/providers/bitstamp-daily.provider.json) requests one year of daily spot candles. Try `BTC/USD` with quote currency `USD`. The example excludes Bitstamp’s current candle. Review [Bitstamp’s API and data terms](https://www.bitstamp.net/api/) before distributing or using its data commercially.

## Schema version 1

| Field | Accepted values |
| --- | --- |
| `schemaVersion` | `1` |
| `id` | 2–40 lowercase letters, digits and hyphens, starting with a letter. The snapshot source is `ext/<id>`. |
| `name` | Display name of 1–60 characters |
| `endpoint` | HTTPS URL, or HTTP to a loopback service such as `127.0.0.1`. Plain path segments can include one standalone `{symbol}` segment. Use `query` for query parameters. |
| `markets` | Distinct values from `IDX`, `FX`, `Commodity`, `Crypto`, `US` |
| `symbolFormat` | `raw` sends the instrument symbol as entered in the fetch form, after the app’s usual uppercase normalization. `lowercaseAlphanumeric` strips separators and lowercases the result. |
| `query` | Optional map of up to 16 public string parameters. A value of `{symbol}` inserts the normalized symbol. The URL or query must include a symbol placeholder. |
| `authentication` | `{"type":"none"}`, `{"type":"bearer"}`, or `{"type":"header","name":"X-API-Key"}` |
| `response` | Mapping described below |

Response fields use [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901), including array indexes. An empty pointer selects the entire response or row. Recognized mappings are:

- `rows` selects the array from the complete response.
- `date`, `open`, `high`, `low`, and `close` select fields relative to each row. `volume` is optional. Values can be numbers or numeric strings. Missing volume stays unavailable.
- `dateFormat` is `isoDate` for dates written as `YYYY-MM-DD` or `unixSeconds` for UTC timestamps in seconds. Feed gateways should resolve exchange-specific observation dates before exposing daily bars.
- Optional `currency` and `name` are pointers into the complete response. When `currency` is omitted, the import form determines quote currency. Verify it before fetching.

MangQuant expects 2–25,000 daily candles, each with a unique date and consistent positive OHLC prices. The manifest limit is 32 KB and the response limit is 4 MB. Requests time out after 20 seconds. Redirects are disabled. Put only public information in the manifest and configure any API key through the app. Avoid putting data snapshots or credentials in shared manifests.

The installed definition is bound to its ID. Give a revised feed a new ID so it cannot silently replace the meaning of existing snapshots. Disabling an extension pauses its requests and keeps its cached snapshots and key. To remove the key, enable the extension, open its provider form, and use **Remove key**.
