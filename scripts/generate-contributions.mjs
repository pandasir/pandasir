#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

const login = process.env.GITHUB_LOGIN || "pandasir";
const token = process.env.GITHUB_TOKEN;
const inputPath = process.env.CONTRIBUTIONS_JSON;
const outputPath = process.env.OUTPUT_PATH || "assets/contributions.svg";

const WIDTH = 1200;
const HEIGHT = 310;
const PLOT_X = 300;
const PLOT_Y = 92;
const STEP = 16;
const CELL = 13;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const LEVELS = ["#0E3B2E", "#1B6E58", "#35A65A", "#7EE787"];
const EMPTY = "#161B22";

const query = `
  query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              contributionCount
              date
              weekday
            }
          }
        }
      }
    }
  }
`;

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(value);
}

function formatMonthYear(date) {
  if (!date) return "";
  const [year, month] = date.split("-");
  return `${MONTHS[Number(month) - 1]} ${year}`;
}

async function loadCalendar() {
  if (inputPath) {
    return JSON.parse(fs.readFileSync(inputPath, "utf8"));
  }

  if (!token) {
    throw new Error("Set GITHUB_TOKEN or CONTRIBUTIONS_JSON before generating the heatmap.");
  }

  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "pandasir-profile-heatmap",
    },
    body: JSON.stringify({ query, variables: { login } }),
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL request failed: ${response.status} ${response.statusText}`);
  }

  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((error) => error.message).join("; "));
  }

  return payload.data.user.contributionsCollection.contributionCalendar;
}

function getThresholds(calendar) {
  const counts = calendar.weeks
    .flatMap((week) => week.contributionDays)
    .map((day) => day.contributionCount)
    .filter((count) => count > 0)
    .sort((a, b) => a - b);

  if (!counts.length) return [0, 0, 0];

  const at = (percentile) => counts[Math.min(counts.length - 1, Math.floor(counts.length * percentile))];
  const thresholds = [at(0.25), at(0.5), at(0.75)];

  for (let index = 1; index < thresholds.length; index += 1) {
    if (thresholds[index] <= thresholds[index - 1]) {
      thresholds[index] = thresholds[index - 1] + 1;
    }
  }

  return thresholds;
}

function getLevel(count, thresholds) {
  if (count === 0) return 0;
  if (count <= thresholds[0]) return 1;
  if (count <= thresholds[1]) return 2;
  if (count <= thresholds[2]) return 3;
  return 4;
}

function buildSvg(calendar) {
  const weeks = calendar.weeks ?? [];
  const days = weeks.flatMap((week) => week.contributionDays ?? []);
  const total = calendar.totalContributions ?? days.reduce((sum, day) => sum + day.contributionCount, 0);
  const thresholds = getThresholds(calendar);
  const firstDate = days[0]?.date ?? "";
  const lastDate = days.at(-1)?.date ?? "";
  const totalCells = days.length;

  const monthLabels = [];
  const seenMonths = new Set();
  for (let weekIndex = 0; weekIndex < weeks.length; weekIndex += 1) {
    for (const day of weeks[weekIndex].contributionDays) {
      const key = day.date.slice(0, 7);
      if (seenMonths.has(key)) continue;
      seenMonths.add(key);
      if (weekIndex > 0) {
        monthLabels.push({
          label: MONTHS[Number(day.date.slice(5, 7)) - 1],
          x: PLOT_X + weekIndex * STEP,
        });
      }
    }
  }

  const filteredMonthLabels = [];
  for (const label of monthLabels) {
    if (!filteredMonthLabels.length || label.x - filteredMonthLabels.at(-1).x >= 34) {
      filteredMonthLabels.push(label);
    }
  }

  const cells = [];
  for (let weekIndex = 0; weekIndex < weeks.length; weekIndex += 1) {
    for (const day of weeks[weekIndex].contributionDays) {
      const level = getLevel(day.contributionCount, thresholds);
      const fill = level === 0 ? EMPTY : LEVELS[level - 1];
      const stroke =
        level === 0
          ? ' stroke="#202B36" stroke-width="1"'
          : day.date === lastDate
            ? ' stroke="#E6EDF3" stroke-opacity=".38" stroke-width="1"'
            : "";
      cells.push(
        `<rect x="${PLOT_X + weekIndex * STEP}" y="${PLOT_Y + day.weekday * STEP}" width="${CELL}" height="${CELL}" rx="3.5" fill="${fill}"${stroke}/>`,
      );
    }
  }

  const legend = [0, 1, 2, 3, 4]
    .map((level, index) => {
      const fill = level === 0 ? EMPTY : LEVELS[level - 1];
      const stroke = level === 0 ? ' stroke="#202B36" stroke-width="1"' : "";
      return `<rect x="${86 + index * 16}" y="222" width="${CELL}" height="${CELL}" rx="3.5" fill="${fill}"${stroke}/>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" fill="none" role="img" aria-labelledby="title desc">
  <title id="title">Contribution heatmap for ${escapeXml(login)}</title>
  <desc id="desc">${formatNumber(total)} contributions from ${escapeXml(firstDate)} to ${escapeXml(lastDate)}.</desc>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="${WIDTH}" y2="${HEIGHT}" gradientUnits="userSpaceOnUse">
      <stop stop-color="#0B1118"/>
      <stop offset="1" stop-color="#0D1823"/>
    </linearGradient>
    <linearGradient id="totalGrad" x1="52" y1="100" x2="230" y2="150" gradientUnits="userSpaceOnUse">
      <stop stop-color="#FFFFFF"/>
      <stop offset="1" stop-color="#7EE787"/>
    </linearGradient>
    <radialGradient id="glow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(1090 20) rotate(90) scale(180)">
      <stop stop-color="#7EE787" stop-opacity="0.12"/>
      <stop offset="1" stop-color="#7EE787" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M40 0H0V40" stroke="#1C2733" stroke-width="1"/>
    </pattern>
    <clipPath id="clip">
      <rect width="${WIDTH}" height="${HEIGHT}" rx="24"/>
    </clipPath>
  </defs>

  <g clip-path="url(#clip)">
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#grid)" opacity="0.38"/>
    <circle cx="1090" cy="20" r="180" fill="url(#glow)"/>
    <path d="M-40 310L380 -20" stroke="#7EE787" stroke-opacity="0.04" stroke-width="54"/>

    <text x="52" y="54" fill="#7EE787" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="12" letter-spacing="3">// CONTRIBUTION SIGNAL</text>
    <text x="1148" y="54" text-anchor="end" fill="#536170" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="10" letter-spacing="1.4">${weeks.length} WEEKS / ${totalCells} DAYS</text>

    <text x="50" y="142" fill="url(#totalGrad)" font-family="Helvetica Neue, Arial, sans-serif" font-size="62" font-weight="800" letter-spacing="-2">${formatNumber(total)}</text>
    <text x="54" y="170" fill="#7EE787" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="10" letter-spacing="2.2">CONTRIBUTIONS</text>
    <text x="54" y="190" fill="#5D6A78" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="10" letter-spacing="1.6">LAST 12 MONTHS</text>

    ${filteredMonthLabels
      .map(
        (label) =>
          `<text x="${label.x}" y="80" fill="#6E7B8B" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="9" letter-spacing="1.2">${label.label}</text>`,
      )
      .join("\n    ")}

    <text x="286" y="102" text-anchor="end" fill="#536170" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="9">MON</text>
    <text x="286" y="134" text-anchor="end" fill="#536170" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="9">WED</text>
    <text x="286" y="166" text-anchor="end" fill="#536170" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="9">FRI</text>

    ${cells.join("\n    ")}

    <text x="52" y="232" fill="#6E7B8B" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="9" letter-spacing="1.2">LESS</text>
    ${legend}
    <text x="172" y="232" fill="#6E7B8B" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="9" letter-spacing="1.2">MORE</text>

    <text x="52" y="280" fill="#536170" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="10" letter-spacing="1.4">GITHUB.COM/${escapeXml(login.toUpperCase())}</text>
    <text x="1148" y="280" text-anchor="end" fill="#536170" font-family="SFMono-Regular, Menlo, Consolas, monospace" font-size="10" letter-spacing="1.2">UPDATED ${escapeXml(lastDate)}</text>
  </g>

  <rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${HEIGHT - 1}" rx="23.5" stroke="#202B37"/>
</svg>
`;
}

const calendar = await loadCalendar();
const svg = buildSvg(calendar);
const absoluteOutput = path.resolve(outputPath);
fs.mkdirSync(path.dirname(absoluteOutput), { recursive: true });
fs.writeFileSync(absoluteOutput, svg);
console.log(`Wrote ${outputPath} (${formatNumber(calendar.totalContributions)} contributions).`);
