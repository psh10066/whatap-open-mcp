import { z } from "../mcp/schema.js";
import type { McpServer } from "../mcp/server.js";
import type { WhatapApiClient } from "../api/client.js";
import { formatProjectList, formatAgentList } from "../utils/format.js";
import { PARAM_PROJECT_CODE } from "../utils/descriptions.js";
import {
  classifyAndBuildError,
  appendNextSteps,
} from "../utils/response.js";
import { VERSION } from "../version.js";

export function registerProjectTools(
  server: McpServer,
  client: WhatapApiClient
) {
  server.tool(
    "whatap_list_projects",
    "Returns all monitoring projects with pcode (project code), name, platform, and product type.\n\n" +
      "WHEN TO CALL:\n" +
      "- Call this ONLY if you do NOT already have a projectCode.\n" +
      "- If the user provides a projectCode (e.g., 'project 5490'), skip this and call the needed tool directly.\n" +
      "- Do NOT call this as a prerequisite when you already know the pcode.",
    {},
    async () => {
      try {
        const projects = await client.listProjects();
        const text = formatProjectList(
          projects as unknown as Array<Record<string, unknown>>
        );
        const versioned = `*whatap-mcp v${VERSION}*\n\n${text}`;
        return {
          content: [
            { type: "text" as const, text: appendNextSteps(versioned, "whatap_list_projects") },
          ],
        };
      } catch (err) {
        return classifyAndBuildError(err, { toolName: "whatap_list_projects" });
      }
    }
  );

  server.tool(
    "whatap_project_info",
    "Get detailed info about a specific project (platform, product type, status, gateway). " +
      "Only call this when the user explicitly asks about project details. " +
      "Do NOT call as a prerequisite before querying data — it is not needed for data queries.",
    { projectCode: z.number().describe(PARAM_PROJECT_CODE) },
    async ({ projectCode }) => {
      try {
        const project = await client.getProjectInfo(projectCode);
        const lines = [
          `## Project: ${project.name}`,
          "",
          `- **pcode**: ${project.projectCode}`,
          `- **Platform**: ${project.platform ?? "unknown"}`,
          `- **Product Type**: ${project.productType ?? "unknown"}`,
          `- **Status**: ${project.status ?? "unknown"}`,
          ...(project.gatewayName
            ? [`- **Gateway**: ${project.gatewayName}`]
            : []),
        ];
        const text = lines.join("\n");
        return {
          content: [
            { type: "text" as const, text: appendNextSteps(text, "whatap_project_info") },
          ],
        };
      } catch (err) {
        return classifyAndBuildError(err, {
          toolName: "whatap_project_info",
          projectCode,
        });
      }
    }
  );

  server.tool(
    "whatap_list_agents",
    "List servers, app instances, or DB instances in a project. " +
      "Returns agent name (oname), status (active/inactive), IP, and the OID of server and APM agents that " +
      "reported in the last few minutes. Call it to turn a server or agent name into the $oid filter of " +
      "whatap_query_data (e.g. a question about one server by name), or when the user asks about agents. " +
      "Do NOT call as a prerequisite before data queries — it is not needed.",
    { projectCode: z.number().describe(PARAM_PROJECT_CODE) },
    async ({ projectCode }) => {
      try {
        const agents = await client.getAgents(projectCode);
        const oids = await recentOids(client, projectCode);
        const list = (agents as unknown as Array<Record<string, unknown>>).map((a) =>
          a.oid == null && oids.has(String(a.oname)) ? { ...a, oid: oids.get(String(a.oname)) } : a
        );
        const text = formatAgentList(list);
        return {
          content: [
            { type: "text" as const, text: appendNextSteps(text, "whatap_list_agents") },
          ],
        };
      } catch (err) {
        return classifyAndBuildError(err, {
          toolName: "whatap_list_agents",
          projectCode,
        });
      }
    }
  );

}

/**
 * oname → oid from the last few minutes of metrics. The agents API returns
 * only oname, active and host_ip (checked 2026-12-11), so without this a
 * question about one server by name had to scan every server's rows.
 * Server projects read v2/sys/server_base (_name_, _id_ = oid), APM projects
 * v2/app/act_tx/act_tx_oid (oname, oid). Other products, or a failure, give
 * an empty map: the list still shows names.
 */
async function recentOids(client: WhatapApiClient, pcode: number): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  try {
    const info = await client.getProjectInfo(pcode);
    const type = String(info.productType ?? "").toUpperCase();
    const mql = type === "SMS" || type === "INFRA" ? "/v2/sys/server_base" : type === "APM" ? "/v2/app/act_tx/act_tx_oid" : null;
    if (!mql) return out;
    const etime = Date.now();
    const rows = await client.executeMxqlPath(pcode, { stime: etime - 5 * 60_000, etime, mql, limit: 5000 });
    for (const r of rows as Array<Record<string, unknown>>) {
      const name = r["_name_"] ?? r["oname"];
      const oid = mql === "/v2/sys/server_base" ? r["_id_"] : r["oid"];
      if (name != null && oid != null && !out.has(String(name))) out.set(String(name), oid);
    }
  } catch {
    // Names alone are still useful
  }
  return out;
}
