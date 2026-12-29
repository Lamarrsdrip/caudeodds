# ip-country.bin.br

Offline IP → country table used only to find a visitor's country on the
server, to choose the currency and payment methods (server/src/region.ts).

- Source: [ip-location-db](https://github.com/sapics/ip-location-db) `geo-whois-asn-country`
  (npm `@ip-location-db/geo-whois-asn-country`, version 2.3.2026061719).
- Underlying data: WHOIS/ASN records from the five Regional Internet Registries,
  licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) by the
  [Number Resource Organization (NRO)](https://www.nro.net/).
- Same file as XauCloud uses. To refresh it, run XauCloud's `scripts/build-ip-country-table.mjs`.
