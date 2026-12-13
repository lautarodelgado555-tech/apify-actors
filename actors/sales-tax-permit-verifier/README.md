# Sales Tax Permit & Resale Certificate Verifier

**Check whether a customer's sales tax permit or resale certificate number is valid, straight from the state's own registry.** Paste one number or a few hundred and get back, for each one: **valid, invalid or inactive**, the business name and address the state has on file, and whether that name matches the buyer on the certificate.

States covered: **Texas, California, Idaho, Nevada, Mississippi, Arkansas, North Dakota, North Carolina and Hawaii**. More are being added.

> Not affiliated with any state agency. The Actor only uses each state's public, no-login verification tool. Results are informational, not tax or legal advice.

## Why verify resale certificates?

When a buyer gives you a resale certificate, you sell to them without charging sales tax. If the permit number on that certificate turns out to be invalid or closed, most states can hold **you, the seller**, responsible for the tax you did not collect, plus penalties and interest. That is why auditors expect sellers to verify certificates when they accept them and to keep proof.

Doing that by hand means opening a different state website for every customer, learning each form, and copying the answer into a spreadsheet. This Actor does it in one run and gives you a dated record of every check.

**Who uses it:** wholesalers and distributors, B2B e-commerce and marketplaces, manufacturers selling to retailers, accounting and sales tax firms, and AI agents that onboard business customers.

## What you get

One row per permit:

| Field | What it means |
|---|---|
| `result` | `valid`, `invalid` (the state has no such permit), `inactive` (closed, revoked or out of business), or why it could not be checked: `invalid_input`, `unsupported_state`, `error` |
| `isValid` | `true` / `false` (empty when the state could not be checked) |
| `businessName`, `dbaName`, `address` | What the state has on file, where the state shows it |
| `permitStatus`, `startDate`, `endDate` | Status and dates as the state shows them |
| `businessNameMatches` | If you gave the buyer's name: does it match the state's record? |
| `stateMessage` | The state's own wording, for your audit file |
| `source`, `sourceUrl`, `checkedAt` | Where and when it was checked |

### Example

```json
{
  "state": "TX",
  "permitNumber": "17515166332",
  "result": "valid",
  "isValid": true,
  "businessName": "LANDMARK INTERIOR BUILDERS, INC.",
  "address": "7820 PLAINVIEW RD, KRUM, TX, 76249",
  "permitStatus": "Active",
  "startDate": "2016-08-03",
  "businessNameMatches": true,
  "stateMessage": "Active Texas sales tax permit: 1 active outlet(s).",
  "source": "Texas Comptroller of Public Accounts, Active Sales Tax Permit Holders (data.texas.gov)",
  "checkedAt": "2026-12-13T20:15:00.000Z"
}
```

## Input

One permit per line: the state (code or name), then the number as it appears on the certificate. Add `| Business name` to check the name.

```
TX 17515166332
CA 102345678 | Acme Supply Inc
HI GE-116-386-4064-01 | Walmart Inc
```

API users can also send `verifications`: `[{"state": "CA", "permitNumber": "102345678", "businessName": "Acme Supply Inc"}]`.

### What each state needs

| State | Number to enter | What the state shows |
|---|---|---|
| Texas | 11-digit taxpayer number | Active / inactive, legal name, address, outlets |
| California | Seller's permit number (8 to 10 digits) | Valid / invalid, owner and DBA name, address, dates |
| Idaho | Sales & use tax permit number | Valid / invalid, legal and DBA name |
| Nevada | 13-digit location ID (##########-###) | Found / not found |
| Mississippi | Sales permit ID | Valid / invalid (by law, no business name) |
| Arkansas | Sales & use permit number or Streamlined (S...) ID | Found / not found |
| North Dakota | 5 or 6-digit permit number, or Streamlined ID | Found / not found |
| North Carolina | Account ID | Found / not found, taxpayer name |
| Hawaii | GE-###-###-####-## account ID **plus the business name** (Hawaii only searches by name) | Open / closed, name, address |

## Pricing

You pay only when the state gives a definite answer (valid, invalid or inactive). Numbers in the wrong format, states not covered yet and portal errors are **not charged**. Free-plan runs check up to 10 permits per run.

## Tips

- **Schedule it.** Re-check your customer list every month or quarter, and keep the dataset as your audit trail.
- **Give the buyer's name.** A valid number that belongs to a different business is a red flag; `businessNameMatches` catches it where the state shows names.
- **Multistate certificates:** put each state's number on its own line.

## Limits

- Some states verify resale certificates only on paper or by phone (for example Kentucky, Pennsylvania, Virginia), or protect their tool with a captcha (Kansas, Maryland). Those are not covered.
- State tools sometimes go down for maintenance (Mississippi on Sundays). Those checks come back as `error` and are not charged; run them again later.
- A valid permit does not prove that a specific purchase qualifies for the exemption. Keep the signed certificate too.

## Resumen en español

Verifica números de permisos de impuesto a las ventas y certificados de reventa de EE.UU. directamente en el registro oficial de cada estado (Texas, California, Idaho, Nevada, Mississippi, Arkansas, North Dakota, North Carolina y Hawaii). Devuelve si el permiso es válido, inválido o inactivo, el nombre y la dirección registrados, y si el nombre coincide con el del comprador. Solo se cobra cuando el estado da una respuesta definitiva.

---

Found this Actor useful? A quick rating on its Apify Store page helps other people find it. Need another state? Open an issue on the Actor page.
