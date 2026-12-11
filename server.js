require("dotenv").config();
const express = require("express"),
  mysql = require("mysql2/promise"),
  crypto = require("crypto"),
  path = require("path"),
  mail = require("nodemailer"),
  { rateLimit } = require("express-rate-limit");
const app = express();
app.disable("x-powered-by");
const db = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 5,
  waitForConnections: true,
  queueLimit: 0,
  ssl: {
    rejectUnauthorized: false
  }
});
const secret = process.env.ADMIN_PASSWORD;
if (!secret || secret.length < 16)
  throw Error("Set ADMIN_PASSWORD (16+ characters)");
app.use(express.json({ limit: "64kb" }));
app.use("/api", rateLimit({ windowMs: 60000, limit: 100 }));
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res)).catch(next);
const sessions = new Map();
function auth(req, res, next) {
  const t = req.get("authorization")?.replace(/^Bearer /, "");
  if (!t || !(sessions.get(t) > Date.now()))
    return res.status(401).json({ message: "Login required" });
  next();
}
const text = (v, n = 500) =>
  typeof v === "string" ? v.trim().slice(0, n) : "";
const catalog = async () => {
  const [rows] = await db.query("SELECT * FROM products ORDER BY id");
  return rows.map((r) => ({
    ...r,
    features:
      typeof r.features === "string" ? JSON.parse(r.features) : r.features,
  }));
};
app.get(
  "/api/products",
  wrap(async (req, res) => res.json(await catalog())),
);
app.post(
  "/api/admin/login",
  rateLimit({ windowMs: 900000, limit: 10 }),
  (req, res) => {
    const hash = (v) => crypto.createHash("sha256").update(String(v)).digest();
    if (!crypto.timingSafeEqual(hash(req.body.password), hash(secret)))
      return res.status(401).json({ message: "Invalid password" });
    for (const [k, v] of sessions) if (v < Date.now()) sessions.delete(k);
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, Date.now() + 3600000);
    res.json({ token });
  },
);
app.post("/api/admin/logout", auth, (req, res) => {
  sessions.delete(req.get("authorization").slice(7));
  res.json({ ok: true });
});
app.get(
  "/api/admin/enquiries",
  auth,
  wrap(async (req, res) => {
    const [r] = await db.query(
      "SELECT * FROM enquiries ORDER BY id DESC LIMIT 500",
    );
    res.json(r);
  }),
);
app.patch(
  "/api/admin/enquiries/:id",
  auth,
  wrap(async (req, res) => {
    if (!["New", "Contacted", "Quoted", "Closed"].includes(req.body.status))
      return res.status(400).json({ message: "Invalid status" });
    await db.execute("UPDATE enquiries SET status=? WHERE id=?", [
      req.body.status,
      req.params.id,
    ]);
    res.json({ ok: true });
  }),
);
function product(b) {
  const slug = text(b.slug, 100),
    name = text(b.name, 200),
    category = text(b.category, 100),
    image = text(b.image, 500);
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    !name ||
    !category ||
    (image && !/^\/catalog\/[a-zA-Z0-9._-]+$/.test(image))
  )
    throw Object.assign(Error("Invalid product fields or image path"), {
      status: 400,
    });
  return [
    slug,
    name,
    category,
    text(b.short, 1000),
    text(b.description, 5000),
    JSON.stringify(
      Array.isArray(b.features)
        ? b.features.slice(0, 30).map((x) => text(x, 300))
        : [],
    ),
    image,
  ];
}
app.post(
  "/api/admin/products",
  auth,
  wrap(async (req, res) => {
    await db.execute(
      "INSERT INTO products (slug,name,category,short,description,features,image) VALUES (?,?,?,?,?,?,?)",
      product(req.body),
    );
    res.json({ ok: true });
  }),
);
app.put(
  "/api/admin/products/:id",
  auth,
  wrap(async (req, res) => {
    await db.execute(
      "UPDATE products SET slug=?,name=?,category=?,short=?,description=?,features=?,image=? WHERE id=?",
      [...product(req.body), req.params.id],
    );
    res.json({ ok: true });
  }),
);
app.delete(
  "/api/admin/products/:id",
  auth,
  wrap(async (req, res) => {
    await db.execute("DELETE FROM products WHERE id=?", [req.params.id]);
    res.json({ ok: true });
  }),
);
app.post(
  "/api/contact",
  rateLimit({ windowMs: 60000, limit: 5 }),
  wrap(async (req, res) => {
    const b = req.body,
      name = text(b.name, 150),
      email = text(b.email, 254),
      company = text(b.company, 200),
      subject = text(b.subject, 200),
      message = text(b.message, 5000);
    if (!name || !subject || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res
        .status(400)
        .json({ message: "Name, valid email and subject required" });
    let items = [];
    if (Array.isArray(b.items) && b.items.length) {
      const products = await catalog();
      if (b.items.length > 50)
        return res.status(400).json({ message: "Too many items" });
      for (const i of b.items) {
        const p = products.find((p) => p.slug === i.slug);
        if (
          !p ||
          !Number.isInteger(i.quantity) ||
          i.quantity < 1 ||
          i.quantity > 10000
        )
          return res.status(400).json({ message: "Invalid quotation item" });
        items.push({ slug: p.slug, name: p.name, quantity: i.quantity });
      }
    }
    const [r] = await db.execute(
      "INSERT INTO enquiries (name,email,company,subject,message,items) VALUES (?,?,?,?,?,?)",
      [name, email, company, subject, message, JSON.stringify(items)],
    );
    let notification = "not_configured";
    if (
      process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASSWORD &&
      process.env.ENQUIRY_TO
    ) {
      try {
        const port = Number(process.env.SMTP_PORT || 587);
        await mail
          .createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465,
            auth: {
              user: process.env.SMTP_USER,
              pass: process.env.SMTP_PASSWORD,
            },
            connectionTimeout: 8000,
            socketTimeout: 10000,
          })
          .sendMail({
            from: process.env.SMTP_USER,
            to: process.env.ENQUIRY_TO,
            replyTo: email,
            subject: "Website enquiry #" + r.insertId,
            text: `${name}\n${email}\n${company}\n${subject}\n${message}\n${JSON.stringify(items)}`,
          });
        notification = "sent";
      } catch (e) {
        notification = "failed";
        console.error("Notification failed", r.insertId);
      }
    }
    await db.execute("UPDATE enquiries SET notification=? WHERE id=?", [
      notification,
      r.insertId,
    ]);
    res.status(201).json({ id: r.insertId, notification });
  }),
);
app.post(
  "/api/chat",
  rateLimit({ windowMs: 60000, limit: 8 }),
  wrap(async (req, res) => {
    const question = text(req.body.question, 500);
    if (!question) return res.status(400).json({ message: "Enter a question" });
    const products = await catalog();
    const words = question.toLowerCase().match(/[a-z]{3,}/g) || [];
    const ranked = products
      .map((p) => ({
        p,
        score: words.filter((w) => JSON.stringify(p).toLowerCase().includes(w))
          .length,
      }))
      .sort((a, b) => b.score - a.score);
    const suggestions = ranked
      .filter((x) => x.score > 0)
      .slice(0, 3)
      .map((x) => x.p.slug);
    let answer = suggestions.length
      ? "These catalogue products may match your requirements. Confirm suitability with our sales team."
      : "Please describe your screening requirements or contact our sales team.";
    if (process.env.OPENAI_API_KEY) {
      try {
        const response = await fetch(
          "https://api.openai.com/v1/chat/completions",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + process.env.OPENAI_API_KEY,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
              messages: [
                {
                  role: "system",
                  content:
                    "You are a product catalogue assistant. Use only the supplied catalogue. Do not invent specifications, prices or certifications. Do not provide evasion or harmful operational advice. Recommend product names and suggest contacting sales. Catalogue: " +
                    JSON.stringify(
                      products.map(({ name, short, features }) => ({
                        name,
                        short,
                        features,
                      })),
                    ),
                },
                { role: "user", content: question },
              ],
              max_tokens: 250,
            }),
            signal: AbortSignal.timeout(15000),
          },
        );
        if (response.ok) {
          const j = await response.json();
          answer = j.choices[0].message.content || answer;
        }
      } catch (e) {
        console.error("AI unavailable");
      }
    }
    res.json({ answer, suggestions });
  }),
);
app.use("/api", (req, res) =>
  res.status(404).json({ message: "API route not found" }),
);
app.use(express.static(path.join(__dirname, "dist")));
app.get("*", (req, res) =>
  res.sendFile(path.join(__dirname, "dist", "index.html")),
);
app.use((err, req, res, next) => {
  console.error(err.code || err.message);
  res
    .status(err.status || 500)
    .json({
      message:
        err.status === 400 ? err.message : "Request failed. Please try again.",
    });
});
async function start() {
  await db.query(
    `CREATE TABLE IF NOT EXISTS products (id INT AUTO_INCREMENT PRIMARY KEY,slug VARCHAR(100) UNIQUE NOT NULL,name VARCHAR(200) NOT NULL,category VARCHAR(100) NOT NULL,short TEXT,description TEXT,features JSON,image VARCHAR(500))`,
  );
  await db.query(
    `CREATE TABLE IF NOT EXISTS enquiries (id INT AUTO_INCREMENT PRIMARY KEY,name VARCHAR(150),email VARCHAR(254),company VARCHAR(200),subject VARCHAR(200),message TEXT,items JSON,status VARCHAR(20) DEFAULT 'New',notification VARCHAR(30) DEFAULT 'pending',created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
  );
  if (process.env.SEED_PRODUCTS === "true") {
    for (const p of require("./seed.json"))
      await db.execute(
        "INSERT IGNORE INTO products (slug,name,category,short,description,features,image) VALUES (?,?,?,?,?,?,?)",
        product(p),
      );
  }
  const port = Number(process.env.PORT || 5001);

app.listen(port, "0.0.0.0", () => {
  console.log("MySQL connected successfully");
  console.log(`Backend running at http://localhost:${port}`);
});

}
start().catch((e) => {
  console.error(e.code || e.message);
  process.exit(1);
});
