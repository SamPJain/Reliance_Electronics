const http = require("http");
const fs = require("fs/promises");
const path = require("path");

const port = Number(process.env.PORT) || 5000;
const submissionsPath = path.join(__dirname, "data", "contact-submissions.jsonl");

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readJsonBody(request) {
  let body = "";

  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > 10_000) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
  }

  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

const server = http.createServer(async (request, response) => {
  if (request.method !== "POST" || request.url !== "/api/contact") {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  if (!request.headers["content-type"]?.includes("application/json")) {
    sendJson(response, 415, { error: "Content-Type must be application/json." });
    return;
  }

  try {
    const payload = await readJsonBody(request);
    const submission = {
      name: typeof payload.name === "string" ? payload.name.trim().slice(0, 120) : "",
      company: typeof payload.company === "string" ? payload.company.trim().slice(0, 160) : "",
      email: typeof payload.email === "string" ? payload.email.trim().slice(0, 254) : "",
      need: typeof payload.need === "string" ? payload.need.trim().slice(0, 80) : "",
      message: typeof payload.message === "string" ? payload.message.trim().slice(0, 5000) : "",
      receivedAt: new Date().toISOString(),
    };

    if (!submission.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submission.email)) {
      sendJson(response, 400, { error: "A name and valid email address are required." });
      return;
    }

    await fs.mkdir(path.dirname(submissionsPath), { recursive: true });
    await fs.appendFile(submissionsPath, `${JSON.stringify(submission)}\n`, "utf8");
    sendJson(response, 201, { message: "Enquiry received." });
  } catch (error) {
    sendJson(response, error.statusCode || 500, {
      error: error.statusCode ? error.message : "Unable to save your enquiry.",
    });
  }
});

server.listen(port, () => {
  console.log(`Contact API listening on port ${port}`);
});