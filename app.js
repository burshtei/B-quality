(() => {
  "use strict";

  const STORAGE_KEY = "bquality-cms-v2";
  const LEGACY_STORAGE_KEY = "sunless-cms-v2";
  const isAdmin = window.BQUALITY_ADMIN_AUTH === true;
  const WIDTHS = [120, 180, 240, 320];
  const DEFAULT_STATE = {
    viewMode: "published",
    versionCounter: 1,
    published: {
      banner: "ייעוץ אישי, מדידה בבית והתקנה מקצועית · לתאם ביקור",
      heroTitle: "אור, בדיוק|במידה שלכם.",
      heroSubtitle: "אנחנו מאמינים שאור טוב משנה הכול. פתרונות הצללה מדויקים, בעיצוב שנכון לכם — מהחלון הראשון ועד הפרט האחרון.",
      aboutText: "כבר יותר מ־25 שנה שאנחנו עוזרים לאנשים להרגיש בבית. אנחנו משלבים היכרות עמוקה עם חומר, אור וטכנולוגיה — כדי ליצור פתרונות הצללה שנראים נכון, עובדים נכון, ומרגישים בדיוק שלכם.",
      address: "דרך השלום 7, תל אביב",
      hours: "א׳–ה׳ 09:00–18:00 · ו׳ 09:00–13:00",
      phone: "0546565124",
      matrix: [
        { height: 160, prices: [1200, 1500, 1900, 2400] },
        { height: 220, prices: [1450, 1800, 2250, 2850] },
        { height: 280, prices: [1750, 2150, 2700, 3400] },
      ],
      products: [
        { id: 1, name: "וילון רך", room: "סלון", mult: 1, clearance: false },
        { id: 2, name: "רומן טבעי", room: "חדר שינה", mult: 1.08, clearance: false },
        { id: 3, name: "ונציאני עץ", room: "משרד", mult: 1.18, clearance: true, clearanceDiscountPct: 25 },
      ],
    },
    draft: null,
    versions: [],
    audit: [],
  };
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const state = loadState();
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
  let toastTimer;
  let persistenceFailed = false;
  persist();

  function validSnapshot(snapshot) {
    return snapshot && typeof snapshot === "object" &&
      ["banner", "heroTitle", "heroSubtitle", "aboutText", "address", "hours", "phone"].every((key) => typeof snapshot[key] === "string") &&
      Array.isArray(snapshot.matrix) && Array.isArray(snapshot.products);
  }

  function loadState() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!saved) return initializeState(clone(DEFAULT_STATE));
      const parsed = JSON.parse(saved);
      if (!validSnapshot(parsed.published) || !validSnapshot(parsed.draft) || !Array.isArray(parsed.versions) || !Array.isArray(parsed.audit)) {
        throw new Error("מבנה נתונים לא תקין");
      }
      parsed.viewMode = parsed.viewMode === "draft" ? "draft" : "published";
      parsed.versionCounter = Number.isInteger(parsed.versionCounter) && parsed.versionCounter > 0 ? parsed.versionCounter : 1;
      return parsed;
    } catch (error) {
      console.error("Could not load B.Quality state:", error);
      const fresh = initializeState(clone(DEFAULT_STATE));
      return fresh;
    }
  }

  function initializeState(next) {
    next.draft = clone(next.published);
    next.versions = [{ ver: 1, at: new Date().toISOString(), note: "גרסה ראשונית", snap: clone(next.published) }];
    next.audit = [`${new Date().toISOString()} · יצירת מערכת · גרסה ראשונית`];
    return next;
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (error) {
      console.error("Could not persist B.Quality state:", error);
      persistenceFailed = true;
      showToast("השינויים מוצגים באתר אך לא ניתן לשמור אותם בדפדפן.");
      return false;
    }
  }

  function activeSnapshot() {
    return state.viewMode === "draft" ? state.draft : state.published;
  }

  function recordAudit(action, detail = "") {
    state.audit.unshift(`${new Date().toISOString()} · ${action}${detail ? ` · ${detail}` : ""}`);
    state.audit = state.audit.slice(0, 80);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
  }

  function formatPrice(value) {
    return new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 }).format(Math.round(value));
  }

  function phoneHref(phone) {
    return `tel:${String(phone).replace(/[^\d+]/g, "")}`;
  }

  function titleMarkup(text) {
    const parts = String(text).split("|", 2);
    return `${escapeHtml(parts[0])}${parts[1] ? `<br /><em>${escapeHtml(parts[1])}</em>` : ""}`;
  }

  function render() {
    const snapshot = activeSnapshot();
    $("#modeChip").hidden = !isAdmin;
    $("#adminTrigger").hidden = !isAdmin;
    $("#footerAdmin").hidden = !isAdmin;
    if (!isAdmin) {
      $("#adminPanel").hidden = true;
      if (state.viewMode === "draft") state.viewMode = "published";
    }
    $("#announcement").textContent = snapshot.banner;
    $("#heroTitle").innerHTML = titleMarkup(snapshot.heroTitle);
    $("#heroSubtitle").textContent = snapshot.heroSubtitle;
    $("#aboutText").textContent = snapshot.aboutText;
    $("#headerPhone").textContent = snapshot.phone;
    $("#headerPhone").href = phoneHref(snapshot.phone);
    $("#footerPhone").textContent = snapshot.phone;
    $("#footerPhone").href = phoneHref(snapshot.phone);
    $("#footerAddress").textContent = snapshot.address;
    $("#footerHours").textContent = snapshot.hours;
    $("#whatsappLink").href = `https://wa.me/${snapshot.phone.replace(/\D/g, "")}`;
    $("#previewBar").hidden = state.viewMode !== "draft";
    $("#draftVersion").textContent = `· גרסה חיה v${state.versionCounter}`;
    const modeText = state.viewMode === "draft" ? `Draft · v${state.versionCounter}` : `Live · v${state.versionCounter}`;
    for (const chip of [$("#modeChip"), $("#adminModeChip")]) {
      chip.querySelector("span").textContent = modeText;
      chip.classList.toggle("is-draft", state.viewMode === "draft");
    }
    $("#footerVersion").textContent = state.viewMode === "draft" ? `תצוגת טיוטה · v${state.versionCounter}` : `גרסה חיה v${state.versionCounter}`;
    renderCatalog(snapshot);
    renderCalculator(snapshot);
    renderMatrix(snapshot);
    renderProductEditor();
    renderDiff();
    renderVersions();
    setAdminEditing(state.viewMode === "draft");
  }

  function syncContentForm() {
    for (const key of ["banner", "heroTitle", "heroSubtitle", "aboutText", "hours", "phone", "address"]) {
      $("#contentForm").elements[key].value = state.draft[key];
    }
  }

  const productImages = [
    "./assets/product-curtain.svg",
    "./assets/product-roman.svg",
    "./assets/product-wood.svg",
    "./assets/feature-room.svg",
  ];

  function startingPrice(snapshot, product) {
    const height = tierFor(220, snapshot.matrix.map((row) => row.height));
    const row = snapshot.matrix.find((item) => item.height === height);
    const widthIndex = WIDTHS.indexOf(tierFor(180, WIDTHS));
    let price = row.prices[widthIndex] * Number(product.mult || 1);
    if (product.clearance) price *= 1 - Math.max(0, Math.min(90, Number(product.clearanceDiscountPct || 0))) / 100;
    return Math.round(price);
  }

  function renderCatalog(snapshot) {
    const host = $("#catalogGrid");
    host.innerHTML = snapshot.products.length ? snapshot.products.map((product, index) => {
      const price = startingPrice(snapshot, product);
      const discount = product.clearance ? Math.max(0, Number(product.clearanceDiscountPct || 0)) : 0;
      const fullPrice = discount ? Math.round(price / (1 - discount / 100)) : price;
      return `<article class="product-card">
        <div class="product-art"><img src="${productImages[index % productImages.length]}" alt="${escapeHtml(product.name)} בחלל מעוצב" loading="lazy" />
          <span class="product-tag ${product.clearance ? "clearance" : ""}">${product.clearance ? `עודפים · ${discount}% הנחה` : "מיוצר לפי מידה"}</span></div>
        <div class="product-info"><span class="product-room">${escapeHtml(product.room)}</span><h3>${escapeHtml(product.name)}</h3>
          <div class="product-meta"><span class="product-price"><span>החל מ־ </span>${discount ? `<del>₪${formatPrice(fullPrice)}</del> ` : ""}<strong>₪${formatPrice(price)}</strong></span>
          <button class="product-action" data-product-id="${Number(product.id)}">למחשבון <span>←</span></button></div></div></article>`;
    }).join("") : `<div class="empty-catalog">בקרוב נעלה פתרונות חדשים לקולקציה.</div>`;
    $$(".product-action", host).forEach((button) => button.addEventListener("click", () => {
      $("#productSelect").value = button.dataset.productId;
      $("#calculator").scrollIntoView({ behavior: "smooth", block: "start" });
      updatePrice();
    }));
  }

  function renderCalculator(snapshot) {
    const select = $("#productSelect");
    const previous = select.value;
    select.innerHTML = snapshot.products.map((product) =>
      `<option value="${Number(product.id)}">${escapeHtml(product.name)} · ${escapeHtml(product.room)}${product.clearance ? " · עודפים" : ""}</option>`,
    ).join("");
    if (snapshot.products.some((product) => String(product.id) === previous)) select.value = previous;
    updatePrice();
  }

  function tierFor(value, tiers) {
    const sorted = [...tiers].sort((a, b) => a - b);
    return sorted.find((tier) => value <= tier) ?? sorted[sorted.length - 1];
  }

  function calculate(snapshot) {
    const product = snapshot.products.find((item) => String(item.id) === $("#productSelect").value);
    if (!product) return null;
    const width = Math.max(1, Number($("#widthInput").value) || 180);
    const height = Math.max(1, Number($("#heightInput").value) || 220);
    const wTier = tierFor(width, WIDTHS);
    const heights = snapshot.matrix.map((row) => row.height);
    const hTier = tierFor(height, heights);
    const row = snapshot.matrix.find((item) => item.height === hTier);
    const basePrice = row?.prices[WIDTHS.indexOf(wTier)] ?? 0;
    const mult = Number(product.mult || 1);
    const operation = $('input[name="operation"]:checked').value;
    const operationAdjustment = operation === "somfy" ? 950 : 0;
    const clearanceDiscountPct = product.clearance ? Math.max(0, Math.min(90, Number(product.clearanceDiscountPct || 0))) : 0;
    const subtotal = basePrice * mult + operationAdjustment;
    const price = Math.round(subtotal * (1 - clearanceDiscountPct / 100));
    return { product, width, height, wTier, hTier, basePrice, mult, operation, operationAdjustment, clearanceDiscountPct, price };
  }

  function updatePrice() {
    const result = calculate(activeSnapshot());
    const output = $("#priceResult");
    if (!result) {
      output.hidden = true;
      return;
    }
    output.hidden = false;
    output.innerHTML = `<div class="result-top"><div><div class="result-label">הערכה ראשונית עבור ${escapeHtml(result.product.name)}</div><div class="result-price">₪${formatPrice(result.price)}</div></div><span class="result-label">החל מ־</span></div>
      <div class="result-details"><span>מדרגה: ${result.wTier}×${result.hTier} ס"מ</span><span>מחיר בסיס: ₪${formatPrice(result.basePrice)}</span>
      <span>מכפיל מוצר: ×${result.mult}</span><span>הפעלה: ${result.operation === "somfy" ? `Somfy (+₪${formatPrice(result.operationAdjustment)})` : "ידנית"}</span>
      ${result.clearanceDiscountPct ? `<span class="result-clearance">הנחת עודפים: ‎${result.clearanceDiscountPct}%</span>` : ""}</div>`;
  }

  function setAdminEditing(editing) {
    $("#readonlyNotice").hidden = editing;
    const editable = $$("#contentForm input, #contentForm textarea, #matrixEditor input, #productAddForm input, #productEditorList input, #csvPaste, #csvFile");
    editable.forEach((input) => { input.disabled = !editing; });
    $$("#productEditorList button, #importCsv, #productAddForm button").forEach((button) => { button.disabled = !editing; });
    $("#saveContent").disabled = !editing;
  }

  function renderMatrix(snapshot) {
    const host = $("#matrixEditor");
    host.innerHTML = `<table aria-label="טבלת מחירים"><thead><tr><th>גובה \\ רוחב</th>${WIDTHS.map((w) => `<th>${w}</th>`).join("")}</tr></thead><tbody>${snapshot.matrix.map((row) => `<tr><th>${row.height}</th>${row.prices.map((price, index) => `<td><input aria-label="מחיר גובה ${row.height} רוחב ${WIDTHS[index]}" type="number" min="0" step="1" value="${Number(price)}" data-height="${row.height}" data-width-index="${index}" /></td>`).join("")}</tr>`).join("")}</tbody></table>`;
    $$("input", host).forEach((input) => input.addEventListener("change", () => {
      const row = state.draft.matrix.find((item) => item.height === Number(input.dataset.height));
      const value = Number(input.value);
      if (!row || !Number.isFinite(value) || value < 0) {
        input.value = row?.prices[Number(input.dataset.widthIndex)] ?? 0;
        showToast("יש להזין מחיר תקין");
        return;
      }
      row.prices[Number(input.dataset.widthIndex)] = value;
      persist();
      render();
    }));
  }

  function renderProductEditor() {
    $("#productEditorList").innerHTML = state.draft.products.map((product) => `<div class="product-editor" data-id="${Number(product.id)}">
      <b>${escapeHtml(product.name)}</b><small>${escapeHtml(product.room)} · מכפיל ×${Number(product.mult)}${product.clearance ? ` · עודפים ${Number(product.clearanceDiscountPct || 0)}%` : ""}</small>
      <div class="product-editor-controls"><button type="button" data-edit>עריכה</button><button type="button" data-delete>מחיקה</button></div>
    </div>`).join("") || `<div class="no-diff">אין מוצרים בקטלוג.</div>`;
    $$("#productEditorList [data-delete]").forEach((button) => button.addEventListener("click", () => {
      if (state.viewMode !== "draft") return;
      const item = button.closest(".product-editor");
      const product = state.draft.products.find((product) => product.id === Number(item.dataset.id));
      state.draft.products = state.draft.products.filter((product) => product.id !== Number(item.dataset.id));
      recordAudit("מחיקת מוצר", product?.name || "");
      persist();
      render();
      showToast("המוצר הוסר מהטיוטה");
    }));
    $$("#productEditorList [data-edit]").forEach((button) => button.addEventListener("click", () => editProduct(button.closest(".product-editor"))));
  }

  function editProduct(item) {
    if (state.viewMode !== "draft") return;
    const product = state.draft.products.find((entry) => entry.id === Number(item.dataset.id));
    if (!product) return;
    item.innerHTML = `<label>שם<input data-field="name" value="${escapeHtml(product.name)}" /></label>
      <label>חלל<input data-field="room" value="${escapeHtml(product.room)}" /></label>
      <label>מכפיל<input data-field="mult" type="number" min="0.1" step="0.05" value="${Number(product.mult)}" /></label>
      <label class="check-row"><input data-field="clearance" type="checkbox" ${product.clearance ? "checked" : ""} /> עודפים</label>
      <label>הנחה %<input data-field="clearanceDiscountPct" type="number" min="0" max="90" value="${Number(product.clearanceDiscountPct || 0)}" /></label>
      <div class="edit-actions"><button type="button" data-cancel>ביטול</button><button type="button" data-save>שמירה</button></div>`;
    item.classList.add("editing-product");
    item.querySelector("[data-cancel]").addEventListener("click", renderProductEditor);
    item.querySelector("[data-save]").addEventListener("click", () => {
      const val = (name) => item.querySelector(`[data-field="${name}"]`);
      const mult = Number(val("mult").value);
      const discount = Number(val("clearanceDiscountPct").value);
      if (!val("name").value.trim() || !val("room").value.trim() || !Number.isFinite(mult) || mult <= 0 || !Number.isFinite(discount) || discount < 0 || discount > 90) {
        showToast("בדקו שם, חלל ומספרים תקינים");
        return;
      }
      Object.assign(product, {
        name: val("name").value.trim(), room: val("room").value.trim(), mult,
        clearance: val("clearance").checked, clearanceDiscountPct: discount,
      });
      recordAudit("עריכת מוצר", product.name);
      persist();
      render();
      showToast("הטיוטה עודכנה");
    });
  }

  const DIFF_FIELDS = [
    ["banner", "באנר עליון"],
    ["heroTitle", "כותרת ראשית"],
    ["hours", "שעות פעילות"],
    ["address", "כתובת"],
    ["phone", "טלפון"],
  ];

  function renderDiff() {
    const published = state.published;
    const draft = state.draft;
    const diffs = DIFF_FIELDS.map(([key, label]) => [label, published[key], draft[key], published[key] !== draft[key]]);
    diffs.push(["מספר מוצרים", published.products.length, draft.products.length, published.products.length !== draft.products.length]);
    const pubRow = published.matrix.find((row) => row.height === 220);
    const draftRow = draft.matrix.find((row) => row.height === 220);
    const pubPrice = pubRow?.prices[1] ?? "—";
    const draftPrice = draftRow?.prices[1] ?? "—";
    diffs.push(["מחיר 220×180 ס״מ", `₪${pubPrice}`, `₪${draftPrice}`, pubPrice !== draftPrice]);
    $("#diffList").innerHTML = diffs.some((entry) => entry[3])
      ? diffs.filter((entry) => entry[3]).map(([label, before, after]) => `<div class="diff-row changed"><b>${escapeHtml(label)}</b><span>${escapeHtml(before)} → ${escapeHtml(after)}</span></div>`).join("")
      : `<div class="no-diff">אין שינויים בין הטיוטה לאתר החי.</div>`;
  }

  function formatDate(dateString) {
    return new Intl.DateTimeFormat("he-IL", { dateStyle: "medium", timeStyle: "short" }).format(new Date(dateString));
  }

  function renderVersions() {
    $("#versionList").innerHTML = [...state.versions].reverse().map((version) => `<div class="version-item"><div><b>v${Number(version.ver)} · ${escapeHtml(version.note)}</b><small>${escapeHtml(formatDate(version.at))}</small></div><button type="button" class="button button-outline" data-restore="${Number(version.ver)}">שחזר</button></div>`).join("");
    $$("#versionList [data-restore]").forEach((button) => button.addEventListener("click", () => restoreVersion(Number(button.dataset.restore))));
    $("#auditList").innerHTML = state.audit.slice(0, 25).map((entry) => {
      const [date, ...detail] = entry.split(" · ");
      return `<li><time>${escapeHtml(formatDate(date))}</time><br />${escapeHtml(detail.join(" · "))}</li>`;
    }).join("");
  }

  function openAdmin(tab = "content") {
    if (!isAdmin) return;
    $("#adminPanel").hidden = false;
    $("#adminPanel").classList.add("open");
    $("#adminPanel").setAttribute("aria-hidden", "false");
    $("#adminBackdrop").hidden = false;
    selectTab(tab);
    render();
    syncContentForm();
    $("#adminClose").focus();
  }

  function closeAdmin() {
    $("#adminPanel").classList.remove("open");
    $("#adminPanel").setAttribute("aria-hidden", "true");
    $("#adminBackdrop").hidden = true;
    if (isAdmin) $("#adminPanel").hidden = true;
  }

  function selectTab(name) {
    $$(".admin-tabs button").forEach((button) => button.classList.toggle("active", button.dataset.tab === name));
    $$(".admin-tab").forEach((section) => section.classList.toggle("active", section.id === `tab-${name}`));
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = persistenceFailed
      ? "השינויים מוצגים באתר אך לא ניתן לשמור אותם בדפדפן."
      : message;
    toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("visible"), 2500);
  }

  function publish() {
    if (!isAdmin) return;
    if (state.viewMode !== "draft") {
      showToast("יש להיכנס למצב טיוטה לפני פרסום.");
      return;
    }
    state.published = clone(state.draft);
    state.versionCounter += 1;
    const record = { ver: state.versionCounter, at: new Date().toISOString(), note: "פרסום טיוטה", snap: clone(state.published) };
    state.versions.push(record);
    state.viewMode = "published";
    recordAudit("פרסום", `גרסה v${state.versionCounter}`);
    persist();
    render();
    syncContentForm();
    showToast(`האתר החי עודכן לגרסה v${state.versionCounter}`);
  }

  function discardDraft() {
    if (!isAdmin) return;
    state.draft = clone(state.published);
    state.viewMode = "published";
    recordAudit("ביטול טיוטה", `חזרה לגרסה v${state.versionCounter}`);
    persist();
    render();
    syncContentForm();
    showToast("הטיוטה בוטלה. האתר החי נשאר ללא שינוי.");
  }

  function restoreVersion(versionNumber) {
    if (!isAdmin) return;
    const record = state.versions.find((version) => version.ver === versionNumber);
    if (!record) {
      showToast("הגרסה לא נמצאה");
      return;
    }
    state.published = clone(record.snap);
    state.draft = clone(record.snap);
    state.versionCounter += 1;
    state.versions.push({ ver: state.versionCounter, at: new Date().toISOString(), note: `שחזור v${versionNumber}`, snap: clone(state.published) });
    state.viewMode = "published";
    recordAudit("שחזור גרסה", `v${versionNumber} שוחזרה כ־v${state.versionCounter}`);
    persist();
    render();
    syncContentForm();
    showToast(`גרסה v${versionNumber} שוחזרה`);
  }

  function parseCsv(text) {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const expected = ["height_cm", "w120", "w180", "w240", "w320"];
    if (lines.length < 2) throw new Error("נדרשת שורת כותרת ולפחות שורת נתונים אחת.");
    const parseLine = (line) => line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
    const headers = parseLine(lines[0]);
    if (headers.length !== expected.length || expected.some((header, index) => headers[index] !== header)) {
      throw new Error("כותרות העמודות חייבות להיות בדיוק: height_cm,w120,w180,w240,w320");
    }
    let previousHeight = 0;
    const matrix = lines.slice(1).map((line, index) => {
      const cells = parseLine(line);
      if (cells.length !== expected.length) throw new Error(`שורה ${index + 2}: נדרשות 5 עמודות.`);
      const values = cells.map(Number);
      if (cells.some((cell) => cell === "" || !Number.isFinite(Number(cell)))) throw new Error(`שורה ${index + 2}: נמצאו ערכים שאינם מספריים.`);
      const [height, ...prices] = values;
      if (!Number.isInteger(height) || height <= 0) throw new Error(`שורה ${index + 2}: הגובה חייב להיות מספר שלם וחיובי.`);
      if (height <= previousHeight) throw new Error("הגבהים חייבים להיות בסדר עולה וללא כפילויות.");
      if (prices.some((price) => price < 0)) throw new Error(`שורה ${index + 2}: המחירים חייבים להיות חיוביים או אפס.`);
      previousHeight = height;
      return { height, prices };
    });
    return matrix;
  }

  function csvText(matrix) {
    return ["height_cm,w120,w180,w240,w320", ...matrix.map((row) => [row.height, ...row.prices].join(","))].join("\n");
  }

  function checkCsv(text, quiet = false) {
    const feedback = $("#csvFeedback");
    try {
      const matrix = parseCsv(text);
      feedback.textContent = `קובץ תקין · ${matrix.length} שורות מחיר`;
      feedback.className = "csv-feedback success";
      return matrix;
    } catch (error) {
      feedback.textContent = error.message;
      feedback.className = "csv-feedback error";
      if (!quiet) return null;
      return null;
    }
  }

  function answerAssistant(question) {
    const snapshot = activeSnapshot();
    const q = question.toLowerCase();
    if (/שעות|פתוח|פתיחה|מתי/.test(q)) return `אנחנו פתוחים ${snapshot.hours}.`;
    if (/כתובת|איפה|מיקום|להגיע/.test(q)) return `נשמח לראות אתכם אצלנו: ${snapshot.address}.`;
    if (/טלפון|להתקשר|מספר/.test(q)) return `אפשר לדבר איתנו בטלפון ${snapshot.phone}.`;
    if (/מנוע|somfy|חשמל|חכם/.test(q)) return "אפשר לבחור במחשבון הפעלה חכמה עם מנועי Somfy. התוספת מחושבת בהצעת המחיר הראשונית.";
    if (/עודפים|מבצע|הנחה|מלאי/.test(q)) {
      const clearance = snapshot.products.filter((product) => product.clearance);
      return clearance.length ? `יש כרגע ${clearance.length} פתרונות עודפים בקטלוג, עם הנחות של ${[...new Set(clearance.map((product) => `${Number(product.clearanceDiscountPct || 0)}%`))].join(" ו־")}. כדאי לבדוק את הזמינות מולנו.` : "כרגע אין פריטי עודפים זמינים בקטלוג. אפשר להתעדכן איתנו לגבי מלאי חדש.";
    }
    if (/מחיר|כמה|עלות|מחשבון/.test(q)) return "אפשר לקבל הערכה ראשונית במחשבון ההצללה בעמוד. בוחרים מוצר ומידות, והמחיר הסופי נקבע אחרי מדידה וייעוץ.";
    return `אני כאן לעזור עם שעות הפעילות (${snapshot.hours}), הכתובת (${snapshot.address}), הטלפון (${snapshot.phone}) או פתרונות הצללה. מה תרצו לדעת?`;
  }

  $("#calculatorForm").addEventListener("submit", (event) => {
    event.preventDefault();
    updatePrice();
    $("#priceResult").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  ["#widthInput", "#heightInput", "#productSelect"].forEach((selector) => $(selector).addEventListener("input", updatePrice));
  $$('input[name="operation"]').forEach((input) => input.addEventListener("change", updatePrice));
  $("#adminTrigger").addEventListener("click", () => openAdmin());
  $("#footerAdmin").addEventListener("click", () => openAdmin("versions"));
  $("#adminClose").addEventListener("click", closeAdmin);
  $("#adminBackdrop").addEventListener("click", closeAdmin);
  $("#menuToggle").addEventListener("click", () => $(".main-nav").classList.toggle("open"));
  $$(".main-nav a").forEach((link) => link.addEventListener("click", () => $(".main-nav").classList.remove("open")));
  $$(".admin-tabs button").forEach((button) => button.addEventListener("click", () => selectTab(button.dataset.tab)));
  $("#enterDraft").addEventListener("click", () => {
    if (!isAdmin) return;
    state.viewMode = "draft";
    persist();
    render();
    syncContentForm();
    showToast("מצב טיוטה פעיל. האתר החי לא השתנה.");
  });
  $("#previewDraft").addEventListener("click", () => {
    if (!isAdmin) return;
    state.viewMode = "draft";
    persist();
    render();
    closeAdmin();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("#publishTop").addEventListener("click", publish);
  $("#publishPanel").addEventListener("click", publish);
  $("#discardDraft").addEventListener("click", discardDraft);
  $("#discardDraftPanel").addEventListener("click", discardDraft);
  $("#refreshDiff").addEventListener("click", renderDiff);
  $("#contentForm").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!isAdmin || state.viewMode !== "draft") return;
    const form = new FormData(event.currentTarget);
    for (const key of ["banner", "heroTitle", "heroSubtitle", "aboutText", "hours", "phone", "address"]) {
      state.draft[key] = String(form.get(key) || "").trim();
    }
    recordAudit("שמירת תוכן", "עודכנו שדות התוכן");
    persist();
    render();
    showToast("השינויים נשמרו בטיוטה");
  });
  $("#contentForm").addEventListener("input", (event) => {
    if (!isAdmin) return;
    if (event.target.name) state.draft[event.target.name] = event.target.value;
  });
  $("#productAddForm").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!isAdmin || state.viewMode !== "draft") return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const room = String(form.get("room") || "").trim();
    const mult = Number(form.get("mult"));
    const discount = Number(form.get("clearanceDiscountPct"));
    if (!name || !room || !Number.isFinite(mult) || mult <= 0 || !Number.isFinite(discount) || discount < 0 || discount > 90) {
      showToast("בדקו את פרטי המוצר וההנחה (0–90%)");
      return;
    }
    const product = {
      id: Math.max(0, ...state.draft.products.map((entry) => Number(entry.id) || 0)) + 1,
      name, room, mult, clearance: form.get("clearance") === "on", clearanceDiscountPct: discount,
    };
    state.draft.products.push(product);
    recordAudit("הוספת מוצר", name);
    persist();
    event.currentTarget.reset();
    event.currentTarget.elements.mult.value = "1";
    event.currentTarget.elements.clearanceDiscountPct.value = "20";
    render();
    showToast("המוצר נוסף לטיוטה");
  });
  $("#exportCsv").addEventListener("click", () => {
    const blob = new Blob([csvText(state.draft.matrix)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bquality-price-matrix.csv";
    link.click();
    URL.revokeObjectURL(url);
  });
  $("#csvPaste").addEventListener("input", (event) => checkCsv(event.target.value, true));
  $("#csvFile").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      $("#csvPaste").value = text;
      checkCsv(text);
    } catch (error) {
      $("#csvFeedback").textContent = `לא ניתן לקרוא את הקובץ: ${error.message}`;
      $("#csvFeedback").className = "csv-feedback error";
    }
  });
  $("#importCsv").addEventListener("click", () => {
    if (!isAdmin || state.viewMode !== "draft") return;
    const matrix = checkCsv($("#csvPaste").value);
    if (!matrix) return;
    state.draft.matrix = matrix;
    recordAudit("ייבוא CSV", `${matrix.length} מדרגות גובה`);
    persist();
    render();
    showToast("המחירון יובא לטיוטה");
    $("#csvFeedback").textContent = "הייבוא הושלם בהצלחה.";
    $("#csvFeedback").className = "csv-feedback success";
  });
  $("#assistantLauncher").addEventListener("click", () => {
    $("#assistantPanel").hidden = !$("#assistantPanel").hidden;
    if (!$("#assistantPanel").hidden) $("#assistantInput").focus();
  });
  $("#assistantClose").addEventListener("click", () => { $("#assistantPanel").hidden = true; });
  $("#assistantForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("#assistantInput");
    const question = input.value.trim();
    if (!question) return;
    const userBubble = document.createElement("div");
    userBubble.className = "assistant-bubble user";
    userBubble.textContent = question;
    $("#assistantMessages").append(userBubble);
    const answer = document.createElement("div");
    answer.className = "assistant-bubble";
    answer.textContent = answerAssistant(question);
    $("#assistantMessages").append(answer);
    input.value = "";
    $("#assistantMessages").scrollTop = $("#assistantMessages").scrollHeight;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAdmin();
      $("#assistantPanel").hidden = true;
    }
  });
  $("#year").textContent = new Date().getFullYear();
  syncContentForm();
  render();
})();
