import React, { useMemo, useState } from "react";
import "./GitHubUserExplorerStyle.css";

export default function GitHubUserExplorerStyle() {
    // ===== Búsqueda individual
    const [username, setUsername] = useState("");
    const [token, setToken] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [profile, setProfile] = useState(null);
    const [repos, setRepos] = useState([]);
    const [commitsByRepo, setCommitsByRepo] = useState({});

    // ===== Comparador (chips)
    const [compareField, setCompareField] = useState("");
    const [selectedUsers, setSelectedUsers] = useState([]); // ["user1","user2",...]
    const [compareLoading, setCompareLoading] = useState(false);
    const [compareError, setCompareError] = useState("");
    const [compareData, setCompareData] = useState(null);

    // ===== Headers compartidos
    const commonHeaders = useMemo(() => {
        const h = { Accept: "application/vnd.github+json" };
        if (token.trim()) h.Authorization = `Bearer ${token.trim()}`;
        return h;
    }, [token]);

    // Lenguaje enfocado para ver gráfica
    const [langFocus, setLangFocus] = useState(null);
    function toggleLangFocus(lang) {
        setLangFocus((prev) => (prev === lang ? null : lang));
    }

    // ===== Búsqueda individual
    async function handleSearch(e) {
        e.preventDefault();
        const user = username.trim();
        if (!user) return;

        setLoading(true);
        setError("");
        setProfile(null);
        setRepos([]);
        setCommitsByRepo({});

        try {
            const userRes = await fetch(
                `https://api.github.com/users/${encodeURIComponent(user)}`,
                { headers: commonHeaders }
            );
            if (!userRes.ok) throw new Error("Usuario no encontrado");
            const userData = await userRes.json();
            setProfile(userData);

            const reposRes = await fetch(
                `https://api.github.com/users/${encodeURIComponent(
                    user
                )}/repos?per_page=100&sort=updated`,
                { headers: commonHeaders }
            );
            if (!reposRes.ok) throw new Error("Error al obtener repositorios");
            const reposData = await reposRes.json();

            const withLangs = await fetchLanguagesForRepos(
                userData.login,
                reposData,
                commonHeaders
            );
            setRepos(withLangs);
        } catch (err) {
            setError(err.message || "Ocurrió un error");
        } finally {
            setLoading(false);
        }
    }

    // ===== Commits por repo (toggle)
    async function toggleCommits(repo) {
        // abrir/cerrar UI
        setCommitsByRepo((prev) => {
            const current = prev[repo.id];
            if (current?.open) {
                return { ...prev, [repo.id]: { ...current, open: false } };
            }
            return {
                ...prev,
                [repo.id]: {
                    open: true,
                    loading: !current?.items?.length,
                    error: "",
                    items: current?.items || [],
                },
            };
        });

        // si ya están cacheados, no vuelvas a pedir
        const cached = commitsByRepo[repo.id];
        if (cached?.items?.length) return;

        try {
            const owner = repo.owner?.login || profile?.login || username.trim();
            const res = await fetch(
                `https://api.github.com/repos/${owner}/${encodeURIComponent(
                    repo.name
                )}/commits?per_page=50`,
                { headers: commonHeaders }
            );
            if (!res.ok) throw new Error("No se pudieron cargar los commits");
            const data = await res.json();

            const items = (Array.isArray(data) ? data : []).map((c) => ({
                sha: c.sha,
                url: c.html_url,
                message: (c.commit?.message || "").split("\n")[0],
                author: c.commit?.author?.name || c.author?.login || "Desconocido",
                date: c.commit?.author?.date || c.commit?.committer?.date,
            }));

            setCommitsByRepo((prev) => ({
                ...prev,
                [repo.id]: { open: true, loading: false, error: "", items },
            }));
        } catch (e) {
            setCommitsByRepo((prev) => ({
                ...prev,
                [repo.id]: {
                    open: true,
                    loading: false,
                    error: e.message || "Error",
                    items: [],
                },
            }));
        }
    }

    // ======== Comparador: chips y handlers ========
    function addUserToCompare() {
        const u = compareField.trim();
        if (!u) return;
        if (selectedUsers.includes(u)) {
            setCompareField("");
            return;
        }
        if (selectedUsers.length >= 3) {
            setCompareError("Máximo 3 usuarios.");
            return;
        }
        setSelectedUsers((prev) => [...prev, u]);
        setCompareField("");
        setCompareError("");
    }

    function removeUserFromCompare(u) {
        setSelectedUsers((prev) => prev.filter((x) => x !== u));
    }

    async function handleCompare(e) {
        if (e) e.preventDefault();
        if (selectedUsers.length < 2) {
            setCompareError("Agrega al menos dos usuarios.");
            return;
        }
        setCompareLoading(true);
        setCompareError("");
        setCompareData(null);

        try {
            const results = await Promise.all(
                selectedUsers.map((u) => fetchAggregateForUser(u))
            );
            const allLangs = new Set();
            results.forEach((x) =>
                Object.keys(x.byLang).forEach((l) => allLangs.add(l))
            );
            setCompareData({ users: results, allLangs });
        } catch (err) {
            setCompareError(err.message || "No se pudo comparar.");
        } finally {
            setCompareLoading(false);
        }
    }

    // ====== Agregador por usuario (usa commonHeaders del scope) ======
    async function fetchAggregateForUser(rawUsername) {
        const u = rawUsername.trim();

        // Perfil
        const userRes = await fetch(
            `https://api.github.com/users/${encodeURIComponent(u)}`,
            { headers: commonHeaders }
        );
        if (!userRes.ok) throw new Error(`No se pudo obtener perfil de ${u}`);
        const user = await userRes.json();

        // Repos
        const reposRes = await fetch(
            `https://api.github.com/users/${encodeURIComponent(u)}/repos?per_page=100&sort=updated`,
            { headers: commonHeaders }
        );
        if (!reposRes.ok) throw new Error(`No se pudo obtener repos de ${u}`);
        const repos = await reposRes.json();

        // Agregados y detalle por repo
        const byLang = {};
        const perRepo = []; // [{name, updated_at, total, langs}]

        for (const r of repos) {
            try {
                const res = await fetch(
                    `https://api.github.com/repos/${user.login}/${encodeURIComponent(r.name)}/languages`,
                    { headers: commonHeaders }
                );
                if (res.ok) {
                    const lm = await res.json();                         // { lang: bytes }
                    const totalBytesRepo = Object.values(lm)
                        .reduce((a, b) => a + (Number(b) || 0), 0);
                    sumLangMaps(byLang, lm);
                    perRepo.push({
                        name: r.name || "",
                        updated_at: r.updated_at || r.pushed_at || r.created_at || null,
                        total: totalBytesRepo,
                        langs: lm,
                    });
                }
            } catch {
                /* ignorar repo con error */
            }
        }

        // Ordena por fecha (asc)
        perRepo.sort((a, b) => new Date(a.updated_at || 0) - new Date(b.updated_at || 0));

        // ✅ Construcción correcta (sin re-declaraciones)
        const seriesByLang = {};                     // <- única declaración
        const langSet = new Set(Object.keys(byLang));
        for (const lang of langSet) {
            seriesByLang[lang] = perRepo.map((rep, i) => {
                const bytes = Number(rep.langs?.[lang] || 0);
                const total = Number(rep.total || 0);
                const pct = total > 0 ? (bytes / total) * 100 : 0;
                return {
                    x: i,
                    percent: Number.isFinite(pct) ? pct : 0,
                    repo: rep.name,
                    date: rep.updated_at,
                };
            });
        }

        const totalBytes = Object.values(byLang).reduce((a, b) => a + (Number(b) || 0), 0);

        return {
            login: user.login,
            avatar_url: user.avatar_url,
            html_url: user.html_url,
            repoCount: repos.length,
            totalBytes,
            byLang,
            percents: toPercentMap(byLang),
            seriesByLang,                                // <- ahora sí llega lleno
        };
    }


    // ===================== RENDER =====================
    return (
        <div className="container">
            <h1 className="title">Buscador de Usuarios GitHub</h1>

            {/* === Toolbar: búsqueda individual (izquierda) + comparador (derecha) === */}
            <div className="toolbar">
                {/* BÚSQUEDA INDIVIDUAL */}
                <form onSubmit={handleSearch} className="search-one">
                    <input
                        type="text"
                        placeholder="Usuario (ej: torvalds)"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="input"
                    />
                    <input
                        type="text"
                        placeholder="Token personal (opcional)"
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        className="input"
                    />
                    <button type="submit" disabled={loading} className="btn">
                        {loading ? "Buscando..." : "Buscar"}
                    </button>
                </form>

                {/* COMPARADOR (chips) */}
                <div className="compare-box">
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            addUserToCompare();
                        }}
                        className="compare-inline"
                    >
                        <input
                            className="input"
                            placeholder="Agregar usuario para comparar"
                            value={compareField}
                            onChange={(e) => setCompareField(e.target.value)}
                        />
                        <button type="submit" className="btn-ghost">
                            Añadir
                        </button>
                    </form>

                    {/* Chips */}
                    <div className="chips">
                        {selectedUsers.map((u) => (
                            <span key={u} className="chip">
                                {u}
                                <button className="chip-x" onClick={() => removeUserFromCompare(u)}>
                                    ×
                                </button>
                            </span>
                        ))}
                    </div>

                    <button
                        className="btn"
                        onClick={handleCompare}
                        disabled={compareLoading || selectedUsers.length < 2}
                        title={selectedUsers.length < 2 ? "Agrega al menos 2 usuarios" : ""}
                    >
                        {compareLoading ? "Comparando..." : "Comparar"}
                    </button>

                    {compareError && <p className="error" style={{ marginTop: 8 }}>{compareError}</p>}
                </div>
            </div>

            {/* ERRORES BÚSQUEDA INDIVIDUAL */}
            {error && <p className="error">{error}</p>}

            {/* PERFIL */}
            {profile && (
                <div className="profile-card">
                    <img src={profile.avatar_url} alt="avatar" className="avatar" />
                    <div>
                        <h2>{profile.name || profile.login}</h2>
                        <p>@{profile.login}</p>
                        {profile.bio && <p>{profile.bio}</p>}
                        <div className="stats">
                            <span>Seguidores: {profile.followers}</span>
                            <span>Siguiendo: {profile.following}</span>
                            <span>Repos públicos: {profile.public_repos}</span>
                        </div>
                    </div>
                </div>
            )}

            {/* REPOS */}
            {repos.length > 0 && (
                <div className="repos">
                    <h3>Repositorios Públicos ({repos.length})</h3>
                    <ul>
                        {repos.map((repo) => (
                            <li key={repo.id} className="repo-card">
                                <a
                                    href={repo.html_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="repo-title"
                                >
                                    {repo.name}
                                </a>
                                <p>{repo.description || "Sin descripción."}</p>

                                <div className="repo-info">
                                    <span>⭐ {repo.stargazers_count}</span>
                                    <span>🍴 {repo.forks_count}</span>
                                    <span>📦 {formatSize(repo.size)}</span>
                                </div>

                                {/* Pastel + leyenda */}
                                {repo.language_breakdown && repo.language_breakdown.length > 0 ? (
                                    <div className="languages-wrap">
                                        <div
                                            className="language-pie"
                                            aria-label="Distribución de lenguajes"
                                            style={{ background: pieGradient(repo.language_breakdown) }}
                                            title={repo.language_breakdown
                                                .map((l) => `${l.name}: ${l.percent.toFixed(1)}%`)
                                                .join(" • ")}
                                        >
                                            <div className="language-pie-center">
                                                {repo.language_breakdown[0].name}
                                            </div>
                                        </div>

                                        <ul className="legend">
                                            {repo.language_breakdown.map((seg) => (
                                                <li key={seg.name} className="legend-item">
                                                    <span
                                                        className="legend-swatch"
                                                        style={{ backgroundColor: colorForLanguage(seg.name) }}
                                                    />
                                                    <span className="legend-text">
                                                        {seg.name} — <strong>{seg.percent.toFixed(1)}%</strong>
                                                    </span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                ) : (
                                    <p className="muted">Sin datos de lenguajes.</p>
                                )}

                                {/* Commits */}
                                <div className="repo-actions">
                                    <button className="btn-ghost" onClick={() => toggleCommits(repo)}>
                                        Commits
                                    </button>
                                </div>

                                {commitsByRepo[repo.id]?.open && (
                                    <div className="commits-panel">
                                        {commitsByRepo[repo.id]?.loading && (
                                            <p className="muted">Cargando commits…</p>
                                        )}
                                        {commitsByRepo[repo.id]?.error && (
                                            <p className="error" style={{ marginTop: 8 }}>
                                                {commitsByRepo[repo.id].error}
                                            </p>
                                        )}
                                        {!commitsByRepo[repo.id]?.loading &&
                                            !commitsByRepo[repo.id]?.error &&
                                            (commitsByRepo[repo.id]?.items?.length ? (
                                                <ul className="commits-list">
                                                    {commitsByRepo[repo.id].items.map((c) => (
                                                        <li key={c.sha} className="commit-item">
                                                            <div className="commit-main">
                                                                <a
                                                                    href={c.url}
                                                                    target="_blank"
                                                                    rel="noreferrer"
                                                                    className="commit-msg"
                                                                >
                                                                    {c.message || "(sin mensaje)"}
                                                                </a>
                                                                <span className="commit-meta">
                                                                    {c.author} — {new Date(c.date).toLocaleString()} —{" "}
                                                                    {c.sha.slice(0, 7)}
                                                                </span>
                                                            </div>
                                                        </li>
                                                    ))}
                                                </ul>
                                            ) : (
                                                <p className="muted">
                                                    Este repositorio no tiene commits visibles.
                                                </p>
                                            ))}
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {/* RESULTADOS COMPARADOR */}
            {compareData && (
                <section className="compare">
                    <h2 className="title" style={{ marginTop: "2rem" }}>
                        Comparación de usuarios
                    </h2>

                    <div className="compare-results">
                        {/* Cabecera */}
                        <div className="compare-head">
                            <div className="cell head left">Lenguaje</div>
                            {compareData.users.map((u) => (
                                <a
                                    key={u.login}
                                    href={u.html_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="cell head"
                                >
                                    <img src={u.avatar_url} alt={u.login} className="avatar-xs" />{" "}
                                    {u.login}
                                    <span className="meta">
                                        ({u.repoCount} repos, {(u.totalBytes / 1024 / 1024).toFixed(1)} MB)
                                    </span>
                                </a>
                            ))}
                        </div>

                        {/* Filas */}
                        {[...compareData.allLangs].sort().map((lang) => (
                            <div key={lang} className="compare-row">
                                <button
                                    type="button"
                                    className="cell left lang-cell"
                                    onClick={() => toggleLangFocus(lang)}
                                    title="Ver gráfica de este lenguaje"
                                >
                                    <span className="legend-swatch" style={{ backgroundColor: colorForLanguage(lang) }} />
                                    {lang}
                                    <span className="lang-cell-tip">{langFocus === lang ? " (ocultar)" : " (ver gráfica)"}</span>
                                </button>

                                {compareData.users.map((u) => {
                                    const p = u.percents[lang] || 0;
                                    return (
                                        <div key={u.login + lang} className="cell">
                                            <div className="bar">
                                                <div
                                                    className="bar-fill"
                                                    style={{ width: `${p.toFixed(2)}%`, background: colorForLanguage(lang) }}
                                                />
                                            </div>
                                            <span className="bar-label">{p.toFixed(1)}%</span>
                                        </div>
                                    );
                                })}

                                {/* Panel de detalle con gráfica vertical por usuario */}
                                {langFocus === lang && (
                                    <div className="lang-detail">
                                        <LineCompareChart
                                            lang={lang}
                                            users={compareData.users}
                                            color={colorForLanguage(lang)}
                                        />
                                        <div className="lang-detail-note">
                                            Serie por repos (ordenados por fecha). Cada punto es un repo del usuario y el valor es
                                            el <strong>% de ese lenguaje dentro de ese repo</strong>.
                                        </div>
                                    </div>
                                )}

                            </div>

                        ))}
                    </div>
                    <p className="muted" style={{ marginTop: 8 }}>
                        La comparación usa <strong>bytes de código</strong> por lenguaje agregados
                        en todos los repos públicos de cada usuario.
                    </p>
                </section>
            )}
        </div>
    );
}

/* ================= Helpers (fuera del componente) ================= */
function LineCompareChart({ lang, users, color }) {
    // tamaño del SVG
    const W = 800;     // ancho base; el contenedor puede hacer overflow-x:auto
    const H = 220;
    const PAD = 28;

    // calcula la escala X según el máximo de repos entre usuarios
    const maxLen = Math.max(
        ...users.map((u) => (u.seriesByLang?.[lang]?.length || 0))
    ) || 1;

    function xPos(i) {
        const innerW = W - PAD * 2;
        return PAD + (innerW * i) / Math.max(1, maxLen - 1);
    }
    function yPos(pct) {
        const MIN_VISUAL = 0.8;                    // % mínimo para que no desaparezca
        const innerH = H - PAD * 2;
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        const v = Math.max(MIN_VISUAL, clamped);
        return PAD + innerH - (innerH * v) / 100;
    }


    function buildPath(series) {
        const clean = series
            .map((p, i) => ({ i, y: Number.isFinite(p.percent) ? p.percent : 0 }))
            .map(({ i, y }) => ({ x: xPos(i), y: yPos(y) }));

        if (clean.length === 0) return "";
        if (clean.length === 1) return `M ${clean[0].x} ${clean[0].y}`; // 1 punto (el path no se ve, pero los círculos sí)

        return clean
            .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x} ${pt.y}`)
            .join(" ");
    }

    const palette = ["#2563eb", "#f59e0b", "#10b981"]; // hasta 3 usuarios
    return (
        <div className="linechart-wrap">
            <svg className="linechart" viewBox={`0 0 ${W} ${H}`} width="100%" height="240">
                {/* ejes simples */}
                <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="#e5e7eb" />
                <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} stroke="#e5e7eb" />

                {/* líneas por usuario */}
                {users.map((u, idx) => {
                    // 👉 serie segura: quita NaN y conserva al menos 1 punto
                    const raw = u.seriesByLang?.[lang] || [];
                    const series = raw.filter((p) => Number.isFinite(p?.percent));

                    if (series.length === 0) {
                        return null; // no hay nada para este usuario
                    }

                    const stroke = palette[idx % palette.length];

                    return (
                        <g key={u.login}>
                            {/* Dibuja el path si hay 2+ puntos */}
                            {series.length >= 2 && (
                                <path d={buildPath(series)} fill="none" stroke={stroke} strokeWidth="2.5" />
                            )}

                            {/* Dibuja siempre los puntos (aunque haya 1 solo) */}
                            {series.map((p, i) => {
                                const yVal = Number.isFinite(p.percent) ? p.percent : 0;
                                return (
                                    <circle
                                        key={u.login + i}
                                        cx={xPos(i)}
                                        cy={yPos(yVal)}
                                        r="3.5"
                                        fill="#fff"
                                        stroke={stroke}
                                        strokeWidth="2"
                                    >
                                        <title>{`${u.login} • ${p.repo} • ${yVal.toFixed(1)}%`}</title>
                                    </circle>
                                );
                            })}
                        </g>
                    );
                })}

                {/* ticks Y (0, 25, 50, 75, 100) */}
                {[0, 25, 50, 75, 100].map((t) => (
                    <g key={t}>
                        <line
                            x1={PAD}
                            x2={W - PAD}
                            y1={yPos(t)}
                            y2={yPos(t)}
                            stroke="#f3f4f6"
                            strokeDasharray="4 4"
                        />
                        <text x={8} y={yPos(t) + 4} fontSize="10" fill="#6b7280">{t}%</text>
                    </g>
                ))}
            </svg>

            {/* leyenda de usuarios */}
            <div className="linechart-legend">
                {users.map((u, idx) => (
                    <div className="legend-row" key={u.login}>
                        <span
                            className="legend-dot"
                            style={{ background: ["#2563eb", "#f59e0b", "#10b981"][idx % 3] }}
                        />
                        <img src={u.avatar_url} alt={u.login} className="avatar-xxs" />
                        <a href={u.html_url} target="_blank" rel="noreferrer" className="legend-user">
                            {u.login}
                        </a>
                    </div>
                ))}
            </div>
        </div>
    );
}

function formatSize(kb) {
    if (kb == null) return "-";
    if (kb < 1024) return `${kb.toLocaleString()} KB`;
    const mb = kb / 1024;
    return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`;
}

function sumLangMaps(target, src) {
    for (const [lang, bytes] of Object.entries(src || {})) {
        if (!bytes || typeof bytes !== "number") continue;
        target[lang] = (target[lang] || 0) + bytes;
    }
    return target;
}

function toPercentMap(byLang) {
    const total = Object.values(byLang).reduce((a, b) => a + b, 0);
    if (!total) return {};
    const out = {};
    for (const [lang, bytes] of Object.entries(byLang)) {
        out[lang] = (bytes / total) * 100;
    }
    return out;
}

function colorForLanguage(lang) {
    if (!lang) return "#999";
    const normalized = decodeURIComponent(
        String(lang).replace(/%2B/g, "+").replace(/%23/g, "#")
    );
    const map = {
        JavaScript: "#f1e05a",
        TypeScript: "#3178c6",
        Python: "#3572A5",
        Java: "#b07219",
        Go: "#00ADD8",
        Ruby: "#701516",
        PHP: "#4F5D95",
        C: "#555555",
        "C++": "#f34b7d",
        "C#": "#178600",
        Shell: "#89e051",
        HTML: "#e34c26",
        CSS: "#563d7c",
        Swift: "#ffac45",
        Kotlin: "#A97BFF",
        Rust: "#dea584",
        Scala: "#c22d40",
        Dart: "#00B4AB",
    };
    return map[normalized] || map[lang] || "#999";
}

function pieGradient(breakdown) {
    let acc = 0;
    const stops = breakdown.map((seg) => {
        const start = acc;
        const end = acc + seg.percent;
        acc = end;
        const color = colorForLanguage(seg.name);
        return `${color} ${start.toFixed(2)}% ${end.toFixed(2)}%`;
    });
    return `conic-gradient(${stops.join(", ")})`;
}

async function fetchLanguagesForRepos(owner, repos, headers) {
    const results = [];
    for (const repo of repos) {
        try {
            const res = await fetch(
                `https://api.github.com/repos/${owner}/${encodeURIComponent(
                    repo.name
                )}/languages`,
                { headers }
            );
            let langs = {};
            if (res.ok) langs = await res.json();
            const breakdown = toPercentages(langs);
            results.push({ ...repo, language_breakdown: breakdown });
        } catch {
            results.push({ ...repo, language_breakdown: [] });
        }
    }
    return results;
}

function toPercentages(obj) {
    const entries = Object.entries(obj || {});
    const total = entries.reduce(
        (acc, [, v]) => acc + (typeof v === "number" ? v : 0),
        0
    );
    if (!total) return [];
    return entries
        .map(([name, bytes]) => ({ name, percent: (bytes / total) * 100 }))
        .sort((a, b) => b.percent - a.percent);
}
