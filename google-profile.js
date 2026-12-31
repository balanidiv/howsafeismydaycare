// Shared by the original Pages site, the Texas server and the offline reader.
// Compose a Maps URL only. Do not call Places or trust links from a data feed.
(function (root, profile) {
  if (typeof module !== "undefined" && module.exports) module.exports = profile;
  else root.daycareGoogleProfile = profile;
})(globalThis, function daycareGoogleProfile(op, listing) {
  function clean(s) { return String(s || "").trim().replace(/\s+/g, " "); }
  function words(s) { return clean(s).normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim(); }
  const name = clean(op.operation_name);
  const city = clean(op.city);
  const zip = clean(op.zipcode).match(/^\d{5}/)?.[0] || "";
  const address = clean(op.location_address) || clean(op.address_line);
  if (op.removed_from_source || !name || !address || (!city && !zip)) return null;

  // HHSC addresses often already end in 'AUSTIN TX- 78704 1234'.
  let addressLine = address.replace(/\bTX\s*[-,]?\s*(\d{5})(?:[ -]\d{4})?$/i, "TX $1");
  if (city && !(" " + words(addressLine) + " ").includes(" " + words(city) + " ")) addressLine += ", " + city;
  if (!/\b(TX|Texas)\b/i.test(addressLine)) addressLine += ", TX";
  if (zip && !words(addressLine).split(" ").includes(zip)) addressLine += " " + zip;
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", name + ", " + addressLine);

  // A first search hit may belong to a different campus. Require the same
  // name and street address including city and ZIP before pinning a Place ID.
  const id = clean(listing?.id).replace(/^places\//, "");
  const direct = !!zip && !!words(name) && /^[a-zA-Z0-9_-]+$/.test(id) &&
    words(listing?.name) === words(name) &&
    words(listing?.address).replace(/ (usa|united states)$/, "") === words(addressLine);
  if (direct) url.searchParams.set("query_place_id", id);
  return { href: url.href, label: direct ? "View Google profile" : "Find on Google Maps" };
});
