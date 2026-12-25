// Lab signals: posts a vote, a note, or a subscribe or unsubscribe email to a Google Form (docs: lab README).
(() => {
  const FORM = "https://docs.google.com/forms/d/e/1FAIpQLSdvfY4HsiHT-1tpRGDg9jFBU5rEY5zu9IFSai8OsoSpmkxaew/formResponse", ENTRY = {"app": "entry.455481753", "kind": "entry.919979920", "email": "entry.121800902", "text": "entry.542581525"};
  const send = (app, kind, fields = {}) => {
    const body = new URLSearchParams({[ENTRY.app]: app, [ENTRY.kind]: kind});
    for (const [k, v] of Object.entries(fields)) body.set(ENTRY[k], v);
    return fetch(FORM, {method: "POST", mode: "no-cors", body});
  };
  // The page's one text line is closed until a vote or "Suggest an idea" opens it.
  const line = document.querySelector("form.line");
  const openLine = from => {
    line.querySelector("label").textContent = from.dataset.line;
    line.querySelector(".row").hidden = false;
    line.querySelector(".sent").textContent = "";
    line.hidden = false;
  };
  // One vote per visitor and page. Tapping the other thumb sends a new row that names the vote it replaces.
  for (const box of document.querySelectorAll("[data-votes]")) {
    const app = box.dataset.votes, key = `lab-vote:${app}`, thumbs = [...box.querySelectorAll("button")];
    let cast = localStorage.getItem(key) || (localStorage.getItem(`lab-liked:${app}`) ? "like" : localStorage.getItem(`lab-want:${app}`) ? "want" : "");
    const mark = kind => thumbs.forEach(b => b.setAttribute("aria-pressed", String(!!kind && (b.dataset.vote === "down") === (kind === "down"))));
    let last = Promise.resolve();
    mark(cast);
    for (const b of thumbs) b.addEventListener("click", () => {
      const kind = b.dataset.vote;
      mark(kind);
      openLine(b);
      last = last.then(async () => {  // one at a time, so quick taps are sent in order
        if (cast && (cast === "down") === (kind === "down")) return;
        await send(app, kind, cast ? {text: `instead of ${cast}`} : {});
        cast = kind;
        localStorage.setItem(key, kind);
      }).catch(() => mark(cast));
    });
  }
  for (const b of document.querySelectorAll("button.quiet")) {
    b.addEventListener("click", () => { openLine(b); line.elements.text.focus(); });
    if (location.hash === "#" + b.id) openLine(b);
  }
  // Share: the phone's own share sheet, a copied link elsewhere. Sends no signal.
  for (const b of document.querySelectorAll("button[data-share]")) {
    const url = b.dataset.share, said = b.nextElementSibling, sheet = navigator.share && matchMedia("(pointer: coarse)").matches;
    b.addEventListener("click", async () => {
      if (sheet) return navigator.share({title: document.title, url}).catch(() => {});  // closed without sharing
      try { await navigator.clipboard.writeText(url); said.textContent = "Link copied"; }
      catch { prompt("Copy this link", url); }
      setTimeout(() => { said.textContent = ""; }, 2000);
    });
  }
  for (const f of document.querySelectorAll("form[data-kind]")) {
    f.addEventListener("submit", e => {
      e.preventDefault();
      const fields = {};
      for (const el of f.elements) if (el.name && el.value.trim()) fields[el.name] = el.value.trim();
      if (!Object.keys(fields).length) return;
      const note = f.querySelector(".sent");
      send(f.dataset.app, f.dataset.kind, fields).then(() => {
        f.reset();
        f.querySelector(".row").hidden = true;
        note.textContent = f.dataset.done;
        if (f.dataset.kind === "subscribe") localStorage.setItem("lab-subscribed", "1");
      }, () => { note.textContent = "Could not send; try again."; });
    });
  }
  for (const v of document.querySelectorAll("video[autoplay]"))
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { v.autoplay = false; v.pause(); }
  // The unsubscribe link in each email carries the address: send it on load.
  const unsub = document.querySelector('form[data-kind="unsubscribe"]');
  const email = new URLSearchParams(location.search).get("email");
  if (unsub && email) { unsub.elements.email.value = email; unsub.requestSubmit(); }
})();
