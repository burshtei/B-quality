import type { PriceRow, Product, SiteSnapshot, SiteState } from "./types";

declare global {
  interface Window {
    BQUALITY_ADMIN_AUTH?: boolean;
    BQUALITY_BOOTSTRAP?: SiteState;
  }
}

(() => {
  "use strict";

  const isAdmin = window.BQUALITY_ADMIN_AUTH === true;
  if (!window.BQUALITY_BOOTSTRAP) {
    console.error("The server did not provide initial B.Quality content.");
    document.body.textContent = "לא ניתן לטעון את תוכן האתר. נסו לרענן את העמוד.";
    return;
  }
  const WIDTHS = [120, 180, 240, 320];
  const CONTENT_FIELDS = ["banner", "heroTitle", "heroSubtitle", "aboutText", "hours", "phone", "address"] as const;
  interface DomElement extends HTMLElement {
    value: string;
    href: string;
    disabled: boolean;
    checked: boolean;
    files: FileList | null;
    name: string;
    elements: HTMLFormControlsCollection;
    reset(): void;
    click(): void;
    download: string;
  }
  const clone = <T>(value: T): T => structuredClone(value);
  const state = window.BQUALITY_BOOTSTRAP;
  state.draft ||= clone(state.published);
  state.versions ||= [];
  state.audit ||= [];
  state.viewMode = "published";
  const $ = <T extends Element = DomElement>(selector: string, scope: ParentNode = document): T => {
    const element = scope.querySelector<T>(selector);
    if (!element) throw new Error(`Missing required page element: ${selector}`);
    return element;
  };
  const $$ = <T extends Element = DomElement>(selector: string, scope: ParentNode = document): T[] =>
    [...scope.querySelectorAll<T>(selector)];
  let toastTimer: ReturnType<typeof setTimeout>;
  let saveQueue: Promise<boolean> = Promise.resolve(true);
  let revealObserver: IntersectionObserver | null = null;
  const observedMotionElements = new WeakSet<Element>();
  const motionSelector = [
    ".trust-strip > div",
    ".process-heading",
    ".process-step",
    ".section-heading",
    ".product-card",
    ".feature-image",
    ".feature-copy",
    ".calculator-intro",
    ".calculator-card",
    ".faq-intro",
    ".faq-list",
    ".clearance-art",
    ".clearance-copy",
    ".contact-strip > *",
  ].join(",");

  function errorMessage(error: unknown, fallback: string): string {
    return error instanceof Error ? error.message : fallback;
  }

  async function adminRequest(url: string, options: RequestInit = {}): Promise<Record<string, unknown>> {
    const headers = new Headers(options.headers);
    headers.set("Content-Type", "application/json");
    headers.set("X-CSRF-Token", state.csrfToken || "");
    const response = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers,
    });
    const result = await response.json().catch((): Record<string, unknown> => ({})) as Record<string, unknown>;
    if (response.status === 401) {
      window.location.assign("/admin");
      throw new Error("פג תוקף החיבור. יש להתחבר שוב.");
    }
    if (!response.ok) {
      if (response.status === 409) {
        showToast("התוכן השתנה בחלון אחר. העמוד יתרענן כדי לטעון את הגרסה העדכנית.");
        setTimeout(() => window.location.reload(), 1200);
      }
      throw Object.assign(new Error(typeof result.error === "string" ? result.error : "לא ניתן לשמור את השינויים."), { status: response.status });
    }
    return result;
  }

  function mergeServerState(updated: Record<string, unknown>): void {
    const viewMode = state.viewMode;
    const csrfToken = state.csrfToken;
    Object.assign(state, updated, { viewMode, csrfToken });
  }

  function persist(action = "שמירת תוכן", detail = "") {
    if (!isAdmin) return Promise.resolve(false);
    const draft = clone(state.draft);
    saveQueue = saveQueue.then(async () => {
      try {
        const updated = await adminRequest("/api/admin/draft", {
          method: "PUT",
          body: JSON.stringify({ draft, revision: state.revision, action, detail }),
        });
        mergeServerState(updated);
        renderDiff();
        renderVersions();
        return true;
      } catch (error) {
        console.error("Could not save B.Quality draft:", error);
        showToast(errorMessage(error, "לא ניתן לשמור את השינויים."));
        return false;
      }
    });
    return saveQueue;
  }

  function activeSnapshot() {
    return state.viewMode === "draft" ? state.draft : state.published;
  }

  function escapeHtml(value: unknown): string {
    const replacements: Record<string, string> = {
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    };
    return String(value).replace(/[&<>"']/g, (char) => replacements[char] ?? char);
  }

  function formatPrice(value: number): string {
    return new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 }).format(Math.round(value));
  }

  function phoneHref(phone: string): string {
    return `tel:${String(phone).replace(/[^\d+]/g, "")}`;
  }

  function titleMarkup(text: string): string {
    const parts = String(text).split("|", 2);
    return `${escapeHtml(parts[0] ?? "")}${parts[1] ? `<br /><em>${escapeHtml(parts[1])}</em>` : ""}`;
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
      const label = chip.querySelector("span");
      if (label) label.textContent = modeText;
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
    observeMotionElements();
  }

  function observeMotionElements(): void {
    const elements = $$(motionSelector);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) {
      elements.forEach((element) => element.classList.add("is-visible"));
      return;
    }

    revealObserver ??= new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 });

    elements.forEach((element) => {
      if (observedMotionElements.has(element)) return;
      observedMotionElements.add(element);
      element.classList.add("motion-ready");
      revealObserver?.observe(element);
    });
  }

  function startHeroSlideshow(): void {
    const host = $("#heroSlideshow");
    const frames = $$(".hero-image", host);
    const count = $("#heroSlideCount");
    const caption = $("#heroSlideCaption");
    const pauseButton = $("#heroPause");
    const scenes = [
      { image: "סלון מואר עם וילונות הצללה רכים", caption: "אור טבעי, בקצב שלכם" },
      { image: "אור שמש נשפך פנימה דרך וילון בהיר", caption: "רכות שמרגישים בכל יום" },
      { image: "וילון בהתאמה אישית בחלל מעוצב", caption: "דיוק שמתחיל בפרטים" },
      { image: "פתרון הצללה מעץ לבית", caption: "חומרים עם נוכחות שקטה" },
    ];
    if (frames.length !== 2) throw new Error("The hero slideshow requires two image layers.");

    let activeFrame = 0;
    let activeScene = 0;
    let paused = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    frames[1].dataset.scene = "1";
    frames[1].setAttribute("aria-hidden", "true");

    const updatePauseButton = (): void => {
      pauseButton.setAttribute("aria-pressed", String(paused));
      pauseButton.setAttribute("aria-label", paused ? "הפעלת תמונות" : "השהיית תמונות");
      pauseButton.textContent = paused ? "▶" : "Ⅱ";
    };

    pauseButton.addEventListener("click", () => {
      paused = !paused;
      updatePauseButton();
    });

    window.setInterval(() => {
      if (paused || document.hidden) return;
      const nextScene = (activeScene + 1) % scenes.length;
      const nextFrame = 1 - activeFrame;
      frames[nextFrame].dataset.scene = String(nextScene);
      frames[nextFrame].setAttribute("aria-hidden", "false");
      frames[nextFrame].classList.add("is-active");
      frames[activeFrame].classList.remove("is-active");
      frames[activeFrame].setAttribute("aria-hidden", "true");
      activeFrame = nextFrame;
      activeScene = nextScene;
      count.textContent = `${String(nextScene + 1).padStart(2, "0")} / ${String(scenes.length).padStart(2, "0")}`;
      caption.textContent = scenes[nextScene].caption;
      host.setAttribute("aria-label", scenes[nextScene].image);
    }, 5600);

    updatePauseButton();
  }

  function syncContentForm() {
    for (const key of CONTENT_FIELDS) {
      const field = $("#contentForm").elements.namedItem(key);
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        field.value = state.draft[key];
      }
    }
  }

  const productImages = [
    "./assets/product-curtain.svg",
    "./assets/product-roman.svg",
    "./assets/product-wood.svg",
    "./assets/feature-room.svg",
  ];

  function startingPrice(snapshot: SiteSnapshot, product: Product): number {
    const height = tierFor(220, snapshot.matrix.map((row) => row.height));
    const row = snapshot.matrix.find((item) => item.height === height);
    const widthIndex = WIDTHS.indexOf(tierFor(180, WIDTHS));
    let price = (row?.prices[widthIndex] ?? 0) * Number(product.mult || 1);
    if (product.clearance) price *= 1 - Math.max(0, Math.min(90, Number(product.clearanceDiscountPct || 0))) / 100;
    return Math.round(price);
  }

  function renderCatalog(snapshot: SiteSnapshot): void {
    const host = $("#catalogGrid");
    host.innerHTML = snapshot.products.length ? snapshot.products.map((product, index) => {
      const price = startingPrice(snapshot, product);
      const discount = product.clearance ? Math.max(0, Number(product.clearanceDiscountPct || 0)) : 0;
      const fullPrice = discount ? Math.round(price / (1 - discount / 100)) : price;
      return `<article class="product-card">
        <div class="product-art"><img src="${productImages[index % productImages.length] ?? productImages[0]}" alt="${escapeHtml(product.name)} בחלל מעוצב" loading="lazy" />
          <span class="product-tag ${product.clearance ? "clearance" : ""}">${product.clearance ? `עודפים · ${discount}% הנחה` : "מיוצר לפי מידה"}</span></div>
        <div class="product-info"><span class="product-room">${escapeHtml(product.room)}</span><h3>${escapeHtml(product.name)}</h3>
          <div class="product-meta"><span class="product-price"><span>החל מ־ </span>${discount ? `<del>₪${formatPrice(fullPrice)}</del> ` : ""}<strong>₪${formatPrice(price)}</strong></span>
          <button class="product-action" data-product-id="${Number(product.id)}">למחשבון <span>←</span></button></div></div></article>`;
    }).join("") : `<div class="empty-catalog">בקרוב נעלה פתרונות חדשים לקולקציה.</div>`;
    $$(".product-action", host).forEach((button) => button.addEventListener("click", () => {
      $("#productSelect").value = button.dataset.productId ?? "";
      $("#calculator").scrollIntoView({ behavior: "smooth", block: "start" });
      updatePrice();
    }));
  }

  function renderCalculator(snapshot: SiteSnapshot): void {
    const select = $("#productSelect");
    const previous = select.value;
    select.innerHTML = snapshot.products.map((product) =>
      `<option value="${Number(product.id)}">${escapeHtml(product.name)} · ${escapeHtml(product.room)}${product.clearance ? " · עודפים" : ""}</option>`,
    ).join("");
    if (snapshot.products.some((product) => String(product.id) === previous)) select.value = previous;
    updatePrice();
  }

  function tierFor(value: number, tiers: number[]): number {
    const sorted = [...tiers].sort((a, b) => a - b);
    return sorted.find((tier) => value <= tier) ?? sorted[sorted.length - 1];
  }

  function calculate(snapshot: SiteSnapshot): {
    product: Product;
    width: number;
    height: number;
    wTier: number;
    hTier: number;
    basePrice: number;
    mult: number;
    operation: string;
    operationAdjustment: number;
    clearanceDiscountPct: number;
    price: number;
  } | null {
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

  function updatePrice(): void {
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

  function setAdminEditing(editing: boolean): void {
    $("#readonlyNotice").hidden = editing;
    const editable = $$("#contentForm input, #contentForm textarea, #matrixEditor input, #productAddForm input, #productEditorList input, #csvPaste, #csvFile");
    editable.forEach((input) => { input.disabled = !editing; });
    $$("#productEditorList button, #importCsv, #productAddForm button").forEach((button) => { button.disabled = !editing; });
    $("#saveContent").disabled = !editing;
  }

  function renderMatrix(snapshot: SiteSnapshot): void {
    const host = $("#matrixEditor");
    host.innerHTML = `<table aria-label="טבלת מחירים"><thead><tr><th>גובה \\ רוחב</th>${WIDTHS.map((w) => `<th>${w}</th>`).join("")}</tr></thead><tbody>${snapshot.matrix.map((row) => `<tr><th>${row.height}</th>${row.prices.map((price, index) => `<td><input aria-label="מחיר גובה ${row.height} רוחב ${WIDTHS[index]}" type="number" min="0" step="1" value="${Number(price)}" data-height="${row.height}" data-width-index="${index}" /></td>`).join("")}</tr>`).join("")}</tbody></table>`;
    $$("input", host).forEach((input) => input.addEventListener("change", () => {
      const row = state.draft.matrix.find((item) => item.height === Number(input.dataset.height));
      const value = Number(input.value);
      if (!row || !Number.isFinite(value) || value < 0) {
        input.value = String(row?.prices[Number(input.dataset.widthIndex)] ?? 0);
        showToast("יש להזין מחיר תקין");
        return;
      }
      row.prices[Number(input.dataset.widthIndex)] = value;
      persist("עדכון מחירון", `${row.height} ס"מ · מדרגת רוחב ${WIDTHS[Number(input.dataset.widthIndex)]}`);
      render();
    }));
  }

  function renderProductEditor(): void {
    $("#productEditorList").innerHTML = state.draft.products.map((product) => `<div class="product-editor" data-id="${Number(product.id)}">
      <b>${escapeHtml(product.name)}</b><small>${escapeHtml(product.room)} · מכפיל ×${Number(product.mult)}${product.clearance ? ` · עודפים ${Number(product.clearanceDiscountPct || 0)}%` : ""}</small>
      <div class="product-editor-controls"><button type="button" data-edit>עריכה</button><button type="button" data-delete>מחיקה</button></div>
    </div>`).join("") || `<div class="no-diff">אין מוצרים בקטלוג.</div>`;
    $$("#productEditorList [data-delete]").forEach((button) => button.addEventListener("click", () => {
      if (state.viewMode !== "draft") return;
      const item = button.closest<HTMLDivElement>(".product-editor");
      if (!item) return;
      const product = state.draft.products.find((product) => product.id === Number(item.dataset.id));
      state.draft.products = state.draft.products.filter((product) => product.id !== Number(item.dataset.id));
      persist("מחיקת מוצר", product?.name || "").then((saved) => {
        if (saved) showToast("המוצר הוסר מהטיוטה");
      });
      render();
    }));
    $$("#productEditorList [data-edit]").forEach((button) => button.addEventListener("click", () => editProduct(button.closest(".product-editor"))));
  }

  function editProduct(item: HTMLElement | null): void {
    if (!item) return;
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
    const cancelButton = item.querySelector<HTMLButtonElement>("[data-cancel]");
    const saveButton = item.querySelector<HTMLButtonElement>("[data-save]");
    if (!cancelButton || !saveButton) throw new Error("The product editor controls are missing.");
    cancelButton.addEventListener("click", renderProductEditor);
    saveButton.addEventListener("click", () => {
      const val = (name: string): HTMLInputElement => {
        const field = item.querySelector<HTMLInputElement>(`[data-field="${name}"]`);
        if (!field) throw new Error(`Missing product field: ${name}`);
        return field;
      };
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
      persist("עריכת מוצר", product.name).then((saved) => {
        if (saved) showToast("הטיוטה עודכנה");
      });
      render();
    });
  }

  const DIFF_FIELDS = [
    ["banner", "באנר עליון"],
    ["heroTitle", "כותרת ראשית"],
    ["hours", "שעות פעילות"],
    ["address", "כתובת"],
    ["phone", "טלפון"],
  ] as const;

  function renderDiff(): void {
    const published = state.published;
    const draft = state.draft;
    const diffs: [string, string | number, string | number, boolean][] = DIFF_FIELDS.map(([key, label]) =>
      [label, published[key], draft[key], published[key] !== draft[key]]);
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

  function formatDate(dateString: string): string {
    return new Intl.DateTimeFormat("he-IL", { dateStyle: "medium", timeStyle: "short" }).format(new Date(dateString));
  }

  function renderVersions(): void {
    $("#versionList").innerHTML = [...state.versions].reverse().map((version) => `<div class="version-item"><div><b>v${Number(version.ver)} · ${escapeHtml(version.note)}</b><small>${escapeHtml(formatDate(version.at))}</small></div><button type="button" class="button button-outline" data-restore="${Number(version.ver)}">שחזר</button></div>`).join("");
    $$("#versionList [data-restore]").forEach((button) => button.addEventListener("click", () => restoreVersion(Number(button.dataset.restore))));
    $("#auditList").innerHTML = state.audit.slice(0, 25).map((entry) => {
      const [date, ...detail] = entry.split(" · ");
      return `<li><time>${escapeHtml(formatDate(date))}</time><br />${escapeHtml(detail.join(" · "))}</li>`;
    }).join("");
  }

  function openAdmin(tab = "content"): void {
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

  function closeAdmin(): void {
    $("#adminPanel").classList.remove("open");
    $("#adminPanel").setAttribute("aria-hidden", "true");
    $("#adminBackdrop").hidden = true;
    if (isAdmin) $("#adminPanel").hidden = true;
  }

  function selectTab(name: string): void {
    $$(".admin-tabs button").forEach((button) => button.classList.toggle("active", button.dataset.tab === name));
    $$(".admin-tab").forEach((section) => section.classList.toggle("active", section.id === `tab-${name}`));
  }

  function showToast(message: string): void {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("visible"), 2500);
  }

  async function publish(): Promise<void> {
    if (!isAdmin) return;
    if (state.viewMode !== "draft") {
      showToast("יש להיכנס למצב טיוטה לפני פרסום.");
      return;
    }
    try {
      if (!(await saveQueue)) {
        showToast("לא ניתן לפרסם לפני שהטיוטה נשמרת בהצלחה.");
        return;
      }
      const updated = await adminRequest("/api/admin/publish", {
        method: "POST",
        body: JSON.stringify({ revision: state.revision }),
      });
      mergeServerState(updated);
      state.viewMode = "published";
      render();
      syncContentForm();
      showToast(`האתר החי עודכן לגרסה v${state.versionCounter}`);
    } catch (error) {
      console.error("Could not publish B.Quality content:", error);
      showToast(errorMessage(error, "לא ניתן לפרסם את השינויים."));
    }
  }

  async function discardDraft(): Promise<void> {
    if (!isAdmin) return;
    try {
      await saveQueue;
      const updated = await adminRequest("/api/admin/discard", {
        method: "POST",
        body: JSON.stringify({ revision: state.revision }),
      });
      mergeServerState(updated);
      state.viewMode = "published";
      render();
      syncContentForm();
      showToast("הטיוטה בוטלה. האתר החי נשאר ללא שינוי.");
    } catch (error) {
      console.error("Could not discard B.Quality draft:", error);
      showToast(errorMessage(error, "לא ניתן לבטל את הטיוטה."));
    }
  }

  async function restoreVersion(versionNumber: number): Promise<void> {
    if (!isAdmin) return;
    try {
      await saveQueue;
      const updated = await adminRequest("/api/admin/restore", {
        method: "POST",
        body: JSON.stringify({ revision: state.revision, version: versionNumber }),
      });
      mergeServerState(updated);
      state.viewMode = "published";
      render();
      syncContentForm();
      showToast(`גרסה v${versionNumber} שוחזרה`);
    } catch (error) {
      console.error("Could not restore B.Quality version:", error);
      showToast(errorMessage(error, "לא ניתן לשחזר את הגרסה."));
    }
  }

  function parseCsv(text: string): PriceRow[] {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const expected = ["height_cm", "w120", "w180", "w240", "w320"];
    if (lines.length < 2) throw new Error("נדרשת שורת כותרת ולפחות שורת נתונים אחת.");
    const parseLine = (line: string): string[] => line.split(",").map((cell: string) => cell.trim().replace(/^"|"$/g, ""));
    const headers = parseLine(lines[0]);
    if (headers.length !== expected.length || expected.some((header, index) => headers[index] !== header)) {
      throw new Error("כותרות העמודות חייבות להיות בדיוק: height_cm,w120,w180,w240,w320");
    }
    let previousHeight = 0;
    const matrix = lines.slice(1).map((line, index) => {
      const cells = parseLine(line);
      if (cells.length !== expected.length) throw new Error(`שורה ${index + 2}: נדרשות 5 עמודות.`);
      const values = cells.map(Number);
      if (cells.some((cell: string) => cell === "" || !Number.isFinite(Number(cell)))) throw new Error(`שורה ${index + 2}: נמצאו ערכים שאינם מספריים.`);
      const height = values[0];
      const prices = values.slice(1);
      if (!Number.isInteger(height) || height <= 0) throw new Error(`שורה ${index + 2}: הגובה חייב להיות מספר שלם וחיובי.`);
      if (height <= previousHeight) throw new Error("הגבהים חייבים להיות בסדר עולה וללא כפילויות.");
      if (prices.some((price: number) => price < 0)) throw new Error(`שורה ${index + 2}: המחירים חייבים להיות חיוביים או אפס.`);
      previousHeight = height;
      return { height, prices };
    });
    return matrix;
  }

  function csvText(matrix: PriceRow[]): string {
    return ["height_cm,w120,w180,w240,w320", ...matrix.map((row) => [row.height, ...row.prices].join(","))].join("\n");
  }

  function checkCsv(text: string, quiet = false): PriceRow[] | null {
    const feedback = $("#csvFeedback");
    try {
      const matrix = parseCsv(text);
      feedback.textContent = `קובץ תקין · ${matrix.length} שורות מחיר`;
      feedback.className = "csv-feedback success";
      return matrix;
    } catch (error) {
      feedback.textContent = errorMessage(error, "לא ניתן לבדוק את הקובץ.");
      feedback.className = "csv-feedback error";
      if (!quiet) return null;
      return null;
    }
  }

  function answerAssistant(question: string): string {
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

  $("#calculatorForm").addEventListener("submit", (event: Event) => {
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
  $("#adminLogout").addEventListener("click", async () => {
    try {
      await adminRequest("/api/auth/logout", { method: "POST", body: "{}" });
      window.location.assign("/");
    } catch (error) {
      console.error("Could not end B.Quality admin session:", error);
      showToast(errorMessage(error, "לא ניתן לסיים את החיבור."));
    }
  });
  $("#menuToggle").addEventListener("click", () => $(".main-nav").classList.toggle("open"));
  $$(".main-nav a").forEach((link) => link.addEventListener("click", () => $(".main-nav").classList.remove("open")));
  $$(".admin-tabs button").forEach((button) => button.addEventListener("click", () => {
    const tab = button.dataset.tab;
    if (tab) selectTab(tab);
  }));
  $("#enterDraft").addEventListener("click", () => {
    if (!isAdmin) return;
    state.viewMode = "draft";
    render();
    syncContentForm();
    showToast("מצב טיוטה פעיל. האתר החי לא השתנה.");
  });
  $("#previewDraft").addEventListener("click", () => {
    if (!isAdmin) return;
    state.viewMode = "draft";
    render();
    closeAdmin();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("#publishTop").addEventListener("click", publish);
  $("#publishPanel").addEventListener("click", publish);
  $("#discardDraft").addEventListener("click", discardDraft);
  $("#discardDraftPanel").addEventListener("click", discardDraft);
  $("#refreshDiff").addEventListener("click", renderDiff);
  $("#contentForm").addEventListener("submit", (event: Event) => {
    event.preventDefault();
    if (!isAdmin || state.viewMode !== "draft") return;
    const form = new FormData(event.currentTarget as HTMLFormElement);
    for (const key of CONTENT_FIELDS) {
      state.draft[key] = String(form.get(key) || "").trim();
    }
    persist("שמירת תוכן", "עודכנו שדות התוכן").then((saved) => {
      if (saved) showToast("השינויים נשמרו בטיוטה");
    });
    render();
  });
  $("#contentForm").addEventListener("input", (event: Event) => {
    if (!isAdmin) return;
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    const field = target.name;
    if (CONTENT_FIELDS.includes(field as typeof CONTENT_FIELDS[number])) {
      state.draft[field as typeof CONTENT_FIELDS[number]] = target.value;
    }
  });
  $("#productAddForm").addEventListener("submit", (event: Event) => {
    event.preventDefault();
    if (!isAdmin || state.viewMode !== "draft") return;
    const form = new FormData(event.currentTarget as HTMLFormElement);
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
    persist("הוספת מוצר", name).then((saved) => {
      if (saved) showToast("המוצר נוסף לטיוטה");
    });
    const formElement = event.currentTarget as HTMLFormElement;
    formElement.reset();
    const multiplier = formElement.elements.namedItem("mult");
    const discountField = formElement.elements.namedItem("clearanceDiscountPct");
    if (multiplier instanceof HTMLInputElement) multiplier.value = "1";
    if (discountField instanceof HTMLInputElement) discountField.value = "20";
    render();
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
  $("#csvPaste").addEventListener("input", (event: Event) => {
    if (event.target instanceof HTMLTextAreaElement) checkCsv(event.target.value, true);
  });
  $("#csvFile").addEventListener("change", async (event: Event) => {
    const file = event.target instanceof HTMLInputElement ? event.target.files?.[0] : undefined;
    if (!file) return;
    try {
      const text = await file.text();
      $("#csvPaste").value = text;
      checkCsv(text);
    } catch (error) {
      $("#csvFeedback").textContent = `לא ניתן לקרוא את הקובץ: ${errorMessage(error, "שגיאה לא ידועה.")}`;
      $("#csvFeedback").className = "csv-feedback error";
    }
  });
  $("#importCsv").addEventListener("click", () => {
    if (!isAdmin || state.viewMode !== "draft") return;
    const matrix = checkCsv($("#csvPaste").value);
    if (!matrix) return;
    state.draft.matrix = matrix;
    persist("ייבוא CSV", `${matrix.length} מדרגות גובה`).then((saved) => {
      if (saved) showToast("המחירון יובא לטיוטה");
    });
    render();
    $("#csvFeedback").textContent = "הייבוא הושלם בהצלחה.";
    $("#csvFeedback").className = "csv-feedback success";
  });
  $("#assistantLauncher").addEventListener("click", () => {
    $("#assistantPanel").hidden = !$("#assistantPanel").hidden;
    if (!$("#assistantPanel").hidden) $("#assistantInput").focus();
  });
  $("#assistantClose").addEventListener("click", () => { $("#assistantPanel").hidden = true; });
  $("#assistantForm").addEventListener("submit", (event: Event) => {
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
  $("#year").textContent = String(new Date().getFullYear());
  syncContentForm();
  render();
  startHeroSlideshow();
  const header = $(".site-header");
  let scrollFrame = 0;
  window.addEventListener("scroll", () => {
    if (scrollFrame) return;
    scrollFrame = window.requestAnimationFrame(() => {
      header.classList.toggle("is-scrolled", window.scrollY > 12);
      scrollFrame = 0;
    });
  }, { passive: true });
})();
