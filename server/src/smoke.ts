import { closePool, getPool } from "./db.js";
import { facilityCounts } from "./queries.js";
import { refreshTexas } from "./refresh.js";

async function main() {
  const city = process.env.SMOKE_CITY || "AUSTIN";
  const limit = process.env.SMOKE_LIMIT ? Number(process.env.SMOKE_LIMIT) : 25;
  console.log(`smoke: city=${city} operationLimit=${limit}`);
  const result = await refreshTexas({
    city,
    operationLimit: limit,
    sendAlerts: false,
    markRemoved: true,
  });
  const counts = await facilityCounts(getPool());
  console.log(JSON.stringify({ result, counts }, null, 2));
  await closePool();
}

main().catch((err) => {
  console.error(err);
  closePool().finally(() => process.exit(1));
});
