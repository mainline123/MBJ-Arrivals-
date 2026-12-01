
const fs = require("fs");
const dns = require("node:dns");

dns.setDefaultResultOrder("ipv4first");

const ARRIVALS_URL =
  "https://www.mbjairport.com/flights?type=arrivals";

const DEPARTURES_URL =
  "https://www.mbjairport.com/flights?type=departures";

const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 45000;

function clean(value = "") {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/* MBJ STATUS COLOURS */

function getStatus(rawHtml = "") {

  const raw = rawHtml.toLowerCase();

  if (
    raw.includes("bg-red") ||
    raw.includes("text-red")
  ) return "Cancelled";

  if (
    raw.includes("bg-orange") ||
    raw.includes("text-orange")
  ) return "Delayed";

  if (
    raw.includes("bg-blue") ||
    raw.includes("text-blue")
  ) return "Arrived";

  if (
    raw.includes("bg-teal") ||
    raw.includes("text-teal")
  ) return "Early";

  if (
    raw.includes("bg-green") ||
    raw.includes("text-green")
  ) return "On-Time";

  return "";
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/* CONNECTION DIAGNOSTICS */

function logError(error) {

  console.error("Error name:", error.name);
  console.error("Error message:", error.message);

  if (error.cause) {

    console.error("Underlying error:", error.cause);

    if (error.cause.code) {
      console.error("Network error code:", error.cause.code);
    }

    if (error.cause.errors) {

      for (const cause of error.cause.errors) {
        console.error("Connection detail:", cause);
      }

    }

  }

}

async function checkDNS() {

  console.log("\nMBJ CONNECTION DIAGNOSTICS");
  console.log("Node.js version:", process.version);
  console.log("Current UTC time:", new Date().toISOString());

  try {

    const addresses = await dns.promises.lookup(
      "www.mbjairport.com",
      { all: true }
    );

    console.log("DNS lookup successful:", addresses);

  } catch (error) {

    console.error("DNS lookup failed:");
    logError(error);

  }

}

/* FETCH OFFICIAL MBJ WEBSITE */

async function fetchPage(url, label) {

  let lastError;

  for (
    let attempt = 1;
    attempt <= MAX_ATTEMPTS;
    attempt++
  ) {

    console.log(
      `\nFetching MBJ ${label}: attempt ${attempt} of ${MAX_ATTEMPTS}`
    );

    console.log("Request URL:", url);

    const controller = new AbortController();

    const timeout = setTimeout(
      () => controller.abort(),
      TIMEOUT_MS
    );

    try {

      const response = await fetch(url, {

        headers: {

          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",

          "Accept":
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",

          "Accept-Language":
            "en-US,en;q=0.9",

          "Cache-Control":
            "no-cache"

        },

        redirect: "follow",
        signal: controller.signal

      });

      console.log("HTTP status:", response.status);
      console.log("Final URL:", response.url);

      if (!response.ok) {

        throw new Error(
          `MBJ ${label} returned HTTP ${response.status}`
        );

      }

      const html = await response.text();

      console.log("Downloaded characters:", html.length);

      if (!html.trim()) {
        throw new Error("Airport returned an empty page.");
      }

      console.log(
        `MBJ ${label} download successful.`
      );

      return html;

    } catch (error) {

      lastError = error;

      console.error(
        `MBJ ${label} attempt ${attempt} failed.`
      );

      logError(error);

    } finally {

      clearTimeout(timeout);

    }

    if (attempt < MAX_ATTEMPTS) {

      const delay = attempt * 5000;

      console.log(
        `Waiting ${delay / 1000} seconds before retrying...`
      );

      await wait(delay);

    }

  }

  throw new Error(
    `Unable to retrieve MBJ ${label} after ${MAX_ATTEMPTS} attempts.`,
    { cause: lastError }
  );

}

/* PARSE ARRIVALS */

function parseArrivals(html) {

  const rows =
    html.match(/<tr[\s\S]*?<\/tr>/gi) || [];

  const flights = [];

  for (const row of rows) {

    const tdMatches =
      row.match(/<td[\s\S]*?<\/td>/gi);

    if (!tdMatches) continue;

    const cells = tdMatches.map(clean);

    if (cells.length < 5) continue;

    const airlineFlight = cells[0];
    const from = cells[1];
    const baggage = cells[2];

    const scheduledMatches =
      cells[3].match(
        /\b\d{1,2}:\d{2}\s*(?:AM|PM)\b/gi
      ) || [];

    const scheduledTime =
      scheduledMatches[0] ||
      cells[3] ||
      "";

    const statusCell = cells[4] || "";

    const actualMatches =
      statusCell.match(
        /\b\d{1,2}:\d{2}\s*(?:AM|PM)\b/gi
      ) || [];

    const actualTime =
      actualMatches[0] || "";

    const status =
      getStatus(tdMatches[4] || "");

    if (!airlineFlight || !from) continue;

    flights.push({

      airlineFlight,
      from,
      baggage,
      scheduledTime,
      actualTime,
      status

    });

  }

  return flights;

}

/* PARSE DEPARTURES */

function parseDepartures(html) {

  const rows =
    html.match(/<tr[\s\S]*?<\/tr>/gi) || [];

  const flights = [];

  for (const row of rows) {

    const tdMatches =
      row.match(/<td[\s\S]*?<\/td>/gi);

    if (!tdMatches) continue;

    const cells = tdMatches.map(clean);

    if (cells.length < 6) continue;

    const airlineFlight = cells[0];
    const to = cells[1];
    const checkInCounters = cells[2] || "";
    const gate = cells[3] || "";

    const departureTimeMatches =
      cells[4].match(
        /\b\d{1,2}:\d{2}\s*(?:AM|PM)\b/gi
      ) || [];

    const scheduledTime =
      departureTimeMatches[0] ||
      cells[4] ||
      "";

    const statusCell = cells[5] || "";

    const statusTimeMatches =
      statusCell.match(
        /\b\d{1,2}:\d{2}\s*(?:AM|PM)\b/gi
      ) || [];

    const actualTime =
      departureTimeMatches[1] ||
      statusTimeMatches[0] ||
      "";

    const status =
      getStatus(tdMatches[5] || "");

    if (!airlineFlight || !to) continue;

    flights.push({

      airlineFlight,
      to,
      checkInCounters,
      gate,
      scheduledTime,
      actualTime,
      status

    });

  }

  return flights;

}

/* FETCH AND VALIDATE FLIGHT DATA */

async function retrieveFlights(url, label, parser) {

  const html = await fetchPage(url, label);

  const flights = parser(html);

  console.log(
    `${label} flights extracted:`,
    flights.length
  );

  if (flights.length === 0) {

    fs.writeFileSync(
      `mbj-${label}-debug.html`,
      html
    );

    throw new Error(
      `No ${label} flights extracted. Existing flight data preserved.`
    );

  }

  console.log(`\n${label.toUpperCase()} STATUS RESULTS:`);

  for (const flight of flights) {

    console.log(
      `${flight.airlineFlight} => ${flight.status || "NO STATUS"}`
    );

  }

  return flights;

}

/* CREATE OUTPUT */

function createOutput(type, sourceUrl, flights, updated) {

  return {

    airport: "MBJ",

    airportName:
      "Sangster International Airport",

    location:
      "Montego Bay, Jamaica",

    type,

    source:
      "Official MBJ Airport website",

    sourceUrl,

    updated,

    flights

  };

}

/* MAIN UPDATE */

async function main() {

  await checkDNS();

  let arrivals = null;
  let departures = null;

  const failures = [];

  /*
    Try arrivals and departures independently.
    A failure in arrivals will not prevent
    the departure connection test.
  */

  try {

    arrivals = await retrieveFlights(
      ARRIVALS_URL,
      "arrivals",
      parseArrivals
    );

  } catch (error) {

    failures.push("Arrivals");
    console.error("\nARRIVALS FAILED:");
    logError(error);

  }

  await wait(2000);

  try {

    departures = await retrieveFlights(
      DEPARTURES_URL,
      "departures",
      parseDepartures
    );

  } catch (error) {

    failures.push("Departures");
    console.error("\nDEPARTURES FAILED:");
    logError(error);

  }

  /*
    Protect existing flight information.
    Do not replace either JSON file unless
    both downloads and parsers succeed.
  */

  if (failures.length > 0) {

    console.error(
      "\nFAILED DATA SOURCES:",
      failures.join(", ")
    );

    console.error(
      "Existing flights.json preserved."
    );

    console.error(
      "Existing departures.json preserved."
    );

    console.error(
      "Last successful update timestamp preserved."
    );

    throw new Error(
      "MBJ update incomplete. Previous flight information retained."
    );

  }

  const updated = new Date().toISOString();

  const arrivalsOutput = createOutput(
    "arrivals",
    ARRIVALS_URL,
    arrivals,
    updated
  );

  const departuresOutput = createOutput(
    "departures",
    DEPARTURES_URL,
    departures,
    updated
  );

  /* Prepare output files before replacing old data */

  fs.writeFileSync(
    "flights.json.tmp",
    JSON.stringify(arrivalsOutput, null, 2)
  );

  fs.writeFileSync(
    "departures.json.tmp",
    JSON.stringify(departuresOutput, null, 2)
  );

  fs.writeFileSync(
    "last_updated.txt.tmp",
    updated
  );

  fs.renameSync(
    "flights.json.tmp",
    "flights.json"
  );

  fs.renameSync(
    "departures.json.tmp",
    "departures.json"
  );

  fs.renameSync(
    "last_updated.txt.tmp",
    "last_updated.txt"
  );

  console.log("\n================================");
  console.log("MBJ UPDATE SUCCESSFUL");
  console.log("Arrivals:", arrivals.length);
  console.log("Departures:", departures.length);
  console.log("Last updated:", updated);
  console.log("================================");

}

main().catch(error => {

  console.error("\nMBJ UPDATE FAILED:");
  logError(error);
  process.exitCode = 1;

});
