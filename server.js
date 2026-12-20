require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const OpenAI = require("openai");
const Stripe = require("stripe");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const app = express();
const PORT = process.env.PORT || 3000;
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "publik.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL,
 plan TEXT NOT NULL DEFAULT 'free',
 stripe_customer_id TEXT,
 stripe_subscription_id TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS generations (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 prompt TEXT NOT NULL,
 result TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(user_id) REFERENCES users(id)
);
`);

const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

app.use(helmet({ contentSecurityPolicy: false }));
// Stripe requires the raw body for signature verification; this route is registered before express.json().
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), (req, res) => {
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return res.status(503).send("Stripe non configuré");
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Signature webhook invalide: ${err.message}`);
  }
  (async () => {
    const obj = event.data.object;
    if (event.type === "checkout.session.completed" && obj.mode === "subscription") {
      const userId = Number(obj.client_reference_id);
      if (userId) db.prepare("UPDATE users SET stripe_customer_id=?, stripe_subscription_id=? WHERE id=?")
        .run(String(obj.customer), String(obj.subscription), userId);
    }
    if (["customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)) {
      const sub = obj;
      const user = db.prepare("SELECT id FROM users WHERE stripe_subscription_id=?").get(sub.id);
      if (user) {
        const active = ["active", "trialing"].includes(sub.status);
        db.prepare("UPDATE users SET plan=? WHERE id=?").run(active ? (sub.metadata.plan || "plus") : "free", user.id);
      }
    }
  })().then(() => res.json({ received: true })).catch(() => res.status(500).send("Erreur webhook"));
});

app.use(express.json({ limit: "40kb" }));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: dataDir }),
  secret: process.env.SESSION_SECRET || "development-only-change-me-please-32chars",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7 * 24 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));

const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: "draft-7", legacyHeaders: false });
const genLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 12, standardHeaders: "draft-7", legacyHeaders: false });
const requireAuth = (req, res, next) => req.session.userId ? next() : res.status(401).json({ error: "Connectez-vous pour continuer." });
const getUser = id => db.prepare("SELECT id,email,plan FROM users WHERE id=?").get(id);

app.get("/api/me", (req, res) => res.json({ user: req.session.userId ? getUser(req.session.userId) : null }));
app.post("/api/register", authLimit, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10)
    return res.status(400).json({ error: "Indiquez un e-mail valide et un mot de passe de 10 caractères minimum." });
  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare("INSERT INTO users(email,password_hash) VALUES(?,?)").run(email, hash);
    req.session.userId = Number(info.lastInsertRowid);
    res.json({ user: getUser(req.session.userId) });
  } catch {
    res.status(409).json({ error: "Cette adresse e-mail est déjà utilisée." });
  }
});
app.post("/api/login", authLimit, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const user = db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if (!user || !(await bcrypt.compare(String(req.body.password || ""), user.password_hash)))
    return res.status(401).json({ error: "E-mail ou mot de passe incorrect." });
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Impossible d'ouvrir la session." });
    req.session.userId = user.id;
    res.json({ user: getUser(user.id) });
  });
});
app.post("/api/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));

app.post("/api/generate", requireAuth, genLimit, async (req, res) => {
  const { business, sector, network, goal, details, tone } = req.body || {};
  if (!business || !goal) return res.status(400).json({ error: "Le nom de l'activité et l'objectif sont obligatoires." });
  if (!openai) return res.status(503).json({ error: "IA non configurée : ajoutez OPENAI_API_KEY dans le fichier .env du serveur." });
  const prompt = `Rédige une publication de marketing honnête et naturelle en français.
Activité: ${String(business).slice(0,100)}
Secteur: ${String(sector || "").slice(0,100)}
Réseau: ${String(network || "Instagram").slice(0,40)}
Objectif: ${String(goal).slice(0,150)}
Informations fournies: ${String(details || "Aucune").slice(0,1200)}
Ton: ${String(tone || "Professionnel").slice(0,80)}
N'invente aucun prix, avis client, adresse, disponibilité ou promotion. Si une donnée manque, reste général. Donne un texte prêt à relire, avec appel à l'action et quelques hashtags pertinents.`;
  try {
    const response = await openai.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-6.3-astra",
      instructions: "Tu es un assistant de rédaction marketing pour petites entreprises. Tu écris en français, sans promesses trompeuses.",
      input: prompt,
      max_output_tokens: 500
    });
    const result = response.output_text || "Aucun texte retourné.";
    db.prepare("INSERT INTO generations(user_id,prompt,result) VALUES(?,?,?)").run(req.session.userId, prompt, result);
    res.json({ result });
  } catch (err) {
    console.error("OpenAI request failed", err.status || err.message);
    res.status(502).json({ error: "La génération a échoué. Vérifiez la configuration IA et réessayez." });
  }
});
app.get("/api/history", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT id,result,created_at FROM generations WHERE user_id=? ORDER BY id DESC LIMIT 30").all(req.session.userId);
  res.json({ items: rows });
});
app.post("/api/billing/checkout", requireAuth, async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Paiements non configurés." });
  const plan = req.body.plan === "business" ? "business" : "plus";
  const price = plan === "business" ? process.env.STRIPE_PRICE_BUSINESS : process.env.STRIPE_PRICE_PLUS;
  if (!price) return res.status(503).json({ error: "Identifiant de prix Stripe manquant." });
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId);
  try {
    const customer = user.stripe_customer_id || (await stripe.customers.create({ email: user.email, metadata: { userId: String(user.id) } })).id;
    db.prepare("UPDATE users SET stripe_customer_id=? WHERE id=?").run(customer, user.id);
    const checkout = await stripe.checkout.sessions.create({
      mode: "subscription", customer, client_reference_id: String(user.id),
      line_items: [{ price, quantity: 1 }],
      subscription_data: { metadata: { userId: String(user.id), plan } },
      success_url: `${process.env.APP_URL}/?billing=success`,
      cancel_url: `${process.env.APP_URL}/?billing=cancel`
    });
    res.json({ url: checkout.url });
  } catch (err) {
    console.error("Stripe checkout failed", err.message);
    res.status(502).json({ error: "Impossible de créer la session de paiement." });
  }
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`Publik AI écoute sur http://localhost:${PORT}`));
