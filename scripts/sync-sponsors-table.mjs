/**
 * Refreshes the README's Current/Past Sponsors tables in the *established*
 * visual format (10-column table, real avatarUrl + display name) — the one
 * hand-built in commit 4dee70c and tuned since, NOT the plain inline-link
 * format the committed update-*-sponsors.mjs / JamesIves action produce.
 * Manual fallback while GitHub Actions is billing-locked on this account.
 */
import { readFileSync, writeFileSync } from "fs";

const token = process.env.PAT;
const file = process.env.SPONSORS_FILE || "README.md";
const COLS = 10;
const MAINTAINER = "fenrir2608";
const PRIVATE_AVATAR =
  "https://raw.githubusercontent.com/JamesIves/github-sponsors-readme-action/dev/.github/assets/placeholder.png";

if (!token) {
  console.error("PAT is required");
  process.exit(1);
}

async function fetchSponsors(activeOnly) {
  const nodes = [];
  let after = null;
  let hasNext = true;

  while (hasNext) {
    const query = `query($after: String) {
      viewer {
        login
        sponsorshipsAsMaintainer(first: 100, after: $after, includePrivate: true, activeOnly: ${activeOnly}, orderBy: {field: CREATED_AT, direction: ASC}) {
          totalCount
          pageInfo { hasNextPage endCursor }
          nodes {
            privacyLevel
            sponsorEntity {
              __typename
              ... on User { login name avatarUrl }
              ... on Organization { login name avatarUrl }
            }
          }
        }
      }
    }`;
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { after } }),
    });
    if (!res.ok) throw new Error(`GitHub GraphQL: HTTP ${res.status}`);
    const json = await res.json();
    if (json.errors?.length) {
      throw new Error(json.errors.map((e) => e.message).join("; "));
    }
    if (json.data?.viewer?.login !== MAINTAINER) {
      // A token for another account would return its (likely empty) sponsors and wipe the tables.
      throw new Error(`PAT belongs to ${json.data?.viewer?.login ?? "unknown"}, expected ${MAINTAINER}`);
    }
    const conn = json.data.viewer.sponsorshipsAsMaintainer;
    nodes.push(...conn.nodes);
    hasNext = conn.pageInfo.hasNextPage;
    after = conn.pageInfo.endCursor;
  }

  return nodes;
}

function sponsorKey(node) {
  return node.sponsorEntity?.login || null;
}

function esc(s) {
  return (s ?? "").replace(/["'<>]/g, "");
}

function cellFor(node) {
  // Private sponsorships are listed by name too (owner's choice); the placeholder
  // is only for entries GitHub returns without an account.
  const isPrivate = !node.sponsorEntity?.login;
  const login = isPrivate ? "" : esc(node.sponsorEntity.login);
  const title = isPrivate ? "Private Sponsor" : esc(node.sponsorEntity.name || node.sponsorEntity.login);
  const avatar = isPrivate ? PRIVATE_AVATAR : esc(node.sponsorEntity.avatarUrl);
  const href = isPrivate ? "https://github.com/sponsors/fenrir2608" : `https://github.com/${login}`;
  return `<td align="center" width="10.0%">
  <a href="${href}" title="${title}"><img src="${avatar}" style="width:100%;max-width:52px;aspect-ratio:1/1;border-radius:50%;display:block;margin:0 auto;" alt="${login || "Private sponsor"}"/></a>
</td>`;
}

function buildTable(nodes) {
  if (!nodes.length) {
    return '<sub>No sponsors yet — <a href="https://github.com/sponsors/fenrir2608">become the first!</a></sub>';
  }
  const rows = [];
  for (let i = 0; i < nodes.length; i += COLS) {
    rows.push(`<tr>\n${nodes.slice(i, i + COLS).map(cellFor).join("\n")}\n</tr>`);
  }
  return `<table width="100%" cellpadding="2" cellspacing="0" border="0">\n<tbody>\n${rows.join("\n")}\n</tbody>\n</table>`;
}

function replaceMarker(readme, marker, content) {
  const regex = new RegExp(`(<!-- ${marker} -->)[\\s\\S]*?(<!-- ${marker} -->)`, "g");
  if (!regex.test(readme)) {
    throw new Error(`${marker} markers not found in ${file}`);
  }
  return readme.replace(regex, (_, open, close) => `${open}\n${content}\n${close}`);
}

const active = await fetchSponsors(true);
const all = await fetchSponsors(false);
const activeKeys = new Set(active.map(sponsorKey).filter(Boolean));
const seen = new Set();
const past = all.filter((n) => {
  const key = sponsorKey(n);
  if (!key || activeKeys.has(key) || seen.has(key)) return false;
  seen.add(key);
  return true;
});

let readme = readFileSync(file, "utf8");
// Sponsorship history never shrinks to zero; an empty result here means a bad token or API response.
if (!all.length && readme.includes("<td")) {
  throw new Error("API returned no sponsorships but README lists sponsors; refusing to wipe the tables");
}
readme = replaceMarker(readme, "current-sponsors", buildTable(active));
readme = replaceMarker(readme, "past-sponsors", buildTable(past));
writeFileSync(file, readme);

console.log(`Current sponsors: ${active.length} (${active.filter((n) => n.privacyLevel === "PRIVATE").length} private, shown by name)`);
console.log(`Past sponsors: ${past.length}`);
