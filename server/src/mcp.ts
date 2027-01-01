import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";
import { z } from "zod";
import type pg from "pg";
import { getPool } from "./db.js";
import { SITE_NAME } from "./config.js";
import {
  facilityRecord,
  licenseStatus,
  resolveFacilityNumber,
  listInspections,
  listRecentViolations,
  listViolations,
  searchFacilities,
} from "./queries.js";
import { parentRiskWord } from "./grade.js";

export type McpDeps = {
  db: pg.Pool;

};

function jsonText(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

export async function handleSearchFacilities(
  db: pg.Pool,
  args: { query: string; city?: string; zip?: string; limit?: number }
) {
  const rows = await searchFacilities(db, args);
  return rows.map((f) => ({
    operation_number: f.operation_number,
    operation_id: f.operation_id,
    name: f.operation_name,
    city: f.city,
    zip: String(f.zipcode || "").slice(0, 5),
    type: f.operation_type,
    license_status: licenseStatus(f),
  }));
}

export async function handleGetFacilityRecord(db: pg.Pool, operation_number: string) {
  const facility = await resolveFacilityNumber(db, operation_number);
  if (!facility) return { error: "not_found", operation_number };
  const [inspections, violations] = await Promise.all([
    listInspections(db, facility.operation_id),
    listViolations(db, facility.operation_id),
  ]);
  const rec = facilityRecord(facility, inspections, violations);

  const last = rec.last_inspection;
  return {
    ...rec,
    last_inspection: last
      ? {
          activity_id: last.activity_id,
          activity_date: last.activity_date,
          activity_type: last.activity_type,
          violation_found: last.violation_found,
        }
      : null,
    inspections: rec.inspections.map((a) => ({
      activity_id: a.activity_id,
      activity_date: a.activity_date,
      activity_type: a.activity_type,
      violation_found: a.violation_found,
    })),
    violations: rec.violations.map((d) => ({
      non_compliance_id: d.non_compliance_id,
      activity_id: d.activity_id,
      standard_risk_level: d.standard_risk_level,
      parent_risk_word: parentRiskWord(d.standard_risk_level),
      standard_number_description: d.standard_number_description,
      narrative: d.narrative,
      corrected_date: d.corrected_date,
      date_correction_verified: d.date_correction_verified,
    })),
    note: `${SITE_NAME} calculates this grade from stored records. It excludes live Google ratings that may appear on the daycare page. See /about for weights.`,
  };
}

export async function handleListRecentViolations(
  db: pg.Pool,
  args: { since?: string; severity?: string; city?: string; limit?: number }
) {
  const rows = await listRecentViolations(db, args);
  return rows.map((d) => ({
    non_compliance_id: d.non_compliance_id,
    operation_number: d.operation_number,
    operation_name: d.operation_name,
    city: d.city,
    standard_risk_level: d.standard_risk_level,
    parent_risk_word: parentRiskWord(d.standard_risk_level),
    standard_number_description: d.standard_number_description,
    narrative: d.narrative,
    corrected_date: d.corrected_date,
  }));
}

export function createMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer(
    { name: "howsafeismydaycare", title: SITE_NAME, version: "0.1.0" },
    { instructions: "Texas HHSC child-care records. Read-only. Verify status with Texas HHSC." }
  );

  server.registerTool(
    "search_facilities",
    {
      description: "Search Texas licensed daycares by name, city, or ZIP.",
      inputSchema: {
        query: z.string().describe("Name, city, ZIP, or operation number"),
        city: z.string().optional().describe("City filter"),
        zip: z.string().optional().describe("ZIP filter"),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async ({ query, city, zip, limit }) => jsonText(await handleSearchFacilities(deps.db, { query, city, zip, limit }))
  );

  server.registerTool(
    "get_facility_record",
    {
      description: "License, inspections, findings, and the official HHSC URL for one operation_number.",
      inputSchema: {
        operation_number: z.string().describe("Texas HHSC operation_number"),
      },
    },
    async ({ operation_number }) => jsonText(await handleGetFacilityRecord(deps.db, operation_number))
  );

  server.registerTool(
    "list_recent_violations",
    {
      description: "Recent non-compliance rows. severity is the HHSC native level (High, Medium High, Medium, Low).",
      inputSchema: {
        since: z
          .string()
          .optional()
          .describe("ISO date/time lower bound on the inspection activity_date (falls back to first_seen)"),
        severity: z.string().optional(),
        city: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async ({ since, severity, city, limit }) =>
      jsonText(await handleListRecentViolations(deps.db, { since, severity, city, limit }))
  );

  return server;
}

export async function handleMcpPost(req: Request, res: Response, db = getPool()): Promise<void> {
  const server = createMcpServer({ db });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  await server.connect(transport);
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await transport.handleRequest(req, res, req.body);
}
