import React, { createContext, useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
const Context = createContext();
export const usePortal = () => useContext(Context);
async function api(path, method = "GET", body, token) {
  const r = await fetch("/api" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.headers.get("content-type")?.includes("application/json"))
    throw Error("API unavailable: check server routing");
  const d = await r.json();
  if (!r.ok) throw Error(d.message || "Request failed");
  return d;
}
export const submitEnquiry = (b) => api("/contact", "POST", b);
export function PortalProvider({ children }) {
  const [products, setProducts] = useState([]),
    [error, setError] = useState(""),
    [cart, setCart] = useState({}),
    [compare, setCompare] = useState([]);
  const refresh = async () => {
    try {
      setProducts(await api("/products"));
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => {
    refresh();
  }, []);
  return (
    <Context.Provider
      value={{ products, refresh, cart, setCart, compare, setCompare }}
    >
      {error && (
        <p role="alert" className="portal-error">
          {error} <button onClick={refresh}>Retry</button>
        </p>
      )}
      {children}
    </Context.Provider>
  );
}
export function ProductActions({ product: p }) {
  const { cart, setCart, compare, setCompare } = usePortal();
  return (
    <div className="portal-actions">
      <button
        onClick={() =>
          setCart((c) => ({
            ...c,
            [p.slug]: Math.min(10000, (c[p.slug] || 0) + 1),
          }))
        }
      >
        Add to RFQ ({cart[p.slug] || 0})
      </button>
      <button
        disabled={!compare.includes(p.slug) && compare.length >= 3}
        onClick={() =>
          setCompare((c) =>
            c.includes(p.slug) ? c.filter((s) => s !== p.slug) : [...c, p.slug],
          )
        }
      >
        {compare.includes(p.slug) ? "Remove comparison" : "Compare"}
      </button>
      <Link to="/rfq">View RFQ</Link>
      <Link to="/compare">View comparison</Link>
    </div>
  );
}
function Panel({ title, children }) {
  return (
    <section className="portal container">
      <h1>{title}</h1>
      {children}
    </section>
  );
}
export function RFQ() {
  const { products, cart, setCart } = usePortal();
  const [status, S] = useState(""),
    [busy, B] = useState(false);
  const items = products
    .filter((p) => cart[p.slug])
    .map((p) => ({ slug: p.slug, quantity: cart[p.slug], name: p.name }));
  return (
    <Panel title="Request a quotation">
      {items.map((p) => (
        <div className="portal-row" key={p.slug}>
          <Link to={"/products/" + p.slug}>{p.name}</Link>
          <label>
            Quantity{" "}
            <input
              type="number"
              min="1"
              max="10000"
              value={p.quantity}
              onChange={(e) =>
                setCart((c) => ({
                  ...c,
                  [p.slug]: Math.max(
                    1,
                    Math.min(10000, Math.floor(Number(e.target.value) || 1)),
                  ),
                }))
              }
            />
          </label>
          <button
            onClick={() =>
              setCart((c) => {
                const n = { ...c };
                delete n[p.slug];
                return n;
              })
            }
          >
            Remove
          </button>
        </div>
      ))}
      {!items.length ? (
        <p>
          Your cart is empty. <Link to="/products">Browse products</Link>
        </p>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = e.currentTarget;
            B(true);
            try {
              const r = await submitEnquiry({
                ...Object.fromEntries(new FormData(f)),
                subject: "Request a quotation",
                items,
              });
              S("Quotation request received #" + r.id);
              setCart({});
            } catch (e) {
              S(e.message);
            } finally {
              B(false);
            }
          }}
        >
          <label>
            Name
            <input name="name" required />
          </label>
          <label>
            Email
            <input name="email" type="email" required />
          </label>
          <label>
            Company
            <input name="company" />
          </label>
          <label>
            Requirements
            <textarea name="message" />
          </label>
          <button disabled={busy}>{busy ? "Submitting…" : "Submit RFQ"}</button>
        </form>
      )}
      <p role="status">{status}</p>
    </Panel>
  );
}
export function Compare() {
  const { products, compare, setCompare } = usePortal();
  const selected = products.filter((p) => compare.includes(p.slug));
  return (
    <Panel title="Compare products">
      <p>Select up to three products.</p>
      <div className="portal-actions">
        {products.map((p) => (
          <label key={p.slug}>
            <input
              type="checkbox"
              checked={compare.includes(p.slug)}
              disabled={!compare.includes(p.slug) && compare.length >= 3}
              onChange={() =>
                setCompare((c) =>
                  c.includes(p.slug)
                    ? c.filter((s) => s !== p.slug)
                    : [...c, p.slug],
                )
              }
            />
            {p.name}
          </label>
        ))}
      </div>
      <div className="portal-scroll">
        <table>
          <thead>
            <tr>
              <th>Attribute</th>
              {selected.map((p) => (
                <th key={p.slug}>{p.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {["image", "category", "short", "description", "features"].map(
              (k) => (
                <tr key={k}>
                  <th>{k}</th>
                  {selected.map((p) => (
                    <td key={p.slug}>
                      {k === "image" ? (
                        <img width="120" src={p.image} alt={p.name} />
                      ) : k === "features" ? (
                        (p.features || []).join(" • ")
                      ) : (
                        p[k]
                      )}
                    </td>
                  ))}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
const blank = {
  slug: "",
  name: "",
  category: "",
  short: "",
  description: "",
  features: "",
  image: "",
};
export function Admin() {
  const { products, refresh } = usePortal();
  const [token, T] = useState(""),
    [rows, R] = useState([]),
    [error, E] = useState(""),
    [edit, D] = useState(blank),
    [busy, B] = useState(false);
  const load = async (t = token) => {
    try {
      R(await api("/admin/enquiries", "GET", null, t));
    } catch (e) {
      E(e.message);
    }
  };
  const run = async (fn) => {
    B(true);
    E("");
    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  };
  if (!token)
    return (
      <Panel title="Admin login">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const password = new FormData(e.currentTarget).get("password");
            run(async () => {
              const r = await api("/admin/login", "POST", { password });
              T(r.token);
              await load(r.token);
            });
          }}
        >
          <label>
            Password
            <input
              type="password"
              name="password"
              required
              autoComplete="current-password"
            />
          </label>
          <button disabled={busy}>Sign in</button>
        </form>
        <p role="alert">{error}</p>
      </Panel>
    );
  return (
    <Panel title="Admin dashboard">
      <div className="portal-actions">
        <button onClick={() => load()}>Refresh enquiries</button>
        <button
          onClick={() =>
            run(async () => {
              await api("/admin/logout", "POST", {}, token);
              T("");
              R([]);
            })
          }
        >
          Sign out
        </button>
      </div>
      <p role="alert">{error}</p>
      <div className="portal-actions">
        <strong>Recent enquiries: {rows.length}</strong>
        <strong>New: {rows.filter((r) => r.status === "New").length}</strong>
        <strong>Products: {products.length}</strong>
      </div>
      <div className="portal-scroll">
        <table>
          <thead>
            <tr>
              {[
                "ID",
                "Customer",
                "Subject",
                "Message / items",
                "Email notification",
                "Status",
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.id}</td>
                <td>
                  {r.name}
                  <br />
                  {r.email}
                  <br />
                  {r.company}
                </td>
                <td>{r.subject}</td>
                <td>
                  {r.message}
                  <br />
                  {typeof r.items === "string"
                    ? r.items
                    : JSON.stringify(r.items)}
                </td>
                <td>{r.notification}</td>
                <td>
                  <select
                    value={r.status}
                    disabled={busy}
                    onChange={(e) => {
                      const status = e.target.value;
                      run(async () => {
                        await api(
                          "/admin/enquiries/" + r.id,
                          "PATCH",
                          { status },
                          token,
                        );
                        await load();
                      });
                    }}
                  >
                    {["New", "Contacted", "Quoted", "Closed"].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>Manage products</h2>
      {products.map((p) => (
        <div className="portal-row" key={p.id}>
          {p.name}
          <button
            onClick={() => D({ ...p, features: (p.features || []).join("\n") })}
          >
            Edit
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (confirm("Delete " + p.name + "?"))
                run(async () => {
                  await api("/admin/products/" + p.id, "DELETE", null, token);
                  await refresh();
                });
            }}
          >
            Delete
          </button>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await api(
              "/admin/products" + (edit.id ? "/" + edit.id : ""),
              edit.id ? "PUT" : "POST",
              { ...edit, features: edit.features.split("\n").filter(Boolean) },
              token,
            );
            D(blank);
            await refresh();
          });
        }}
      >
        <h3>{edit.id ? "Edit product" : "Add product"}</h3>
        {Object.keys(blank).map((k) => (
          <label key={k}>
            {k}
            {["description", "features", "short"].includes(k) ? (
              <textarea
                value={edit[k] || ""}
                onChange={(e) => D((v) => ({ ...v, [k]: e.target.value }))}
              />
            ) : (
              <input
                required={["slug", "name", "category"].includes(k)}
                value={edit[k] || ""}
                onChange={(e) => D((v) => ({ ...v, [k]: e.target.value }))}
              />
            )}
          </label>
        ))}
        <small>
          Features: one per line. Image: /catalog/filename.png (upload image to
          public/catalog before build).
        </small>
        <button disabled={busy}>Save product</button>
        <button type="button" onClick={() => D(blank)}>
          Clear
        </button>
      </form>
    </Panel>
  );
}
export function Chat() {
  const [open, O] = useState(false),
    [question, Q] = useState(""),
    [reply, R] = useState(null),
    [busy, B] = useState(false);
  return (
    <aside className="portal-chat">
      <button onClick={() => O(!open)} aria-expanded={open}>
        {open ? "Close assistant" : "Product assistant"}
      </button>
      {open && (
        <div className="portal-chat-body">
          <p>
            Ask about our product catalogue. Do not enter personal information.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              B(true);
              try {
                R(await api("/chat", "POST", { question }));
              } catch (e) {
                R({ answer: e.message, suggestions: [] });
              } finally {
                B(false);
              }
            }}
          >
            <input
              aria-label="Product question"
              value={question}
              maxLength={500}
              required
              onChange={(e) => Q(e.target.value)}
            />
            <button disabled={busy}>{busy ? "Thinking…" : "Ask"}</button>
          </form>
          {reply && (
            <div role="status">
              <p>{reply.answer}</p>
              {reply.suggestions.map((s) => (
                <p key={s}>
                  <Link to={"/products/" + s}>{s.replaceAll("-", " ")}</Link>
                </p>
              ))}
              <Link to="/contact">Contact sales</Link>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
