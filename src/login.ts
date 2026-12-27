"use strict";

const form = document.querySelector<HTMLFormElement>("#loginForm");
const errorMessage = document.querySelector<HTMLElement>("#loginError");
const submitButton = document.querySelector<HTMLButtonElement>("#loginButton");

if (!form || !errorMessage || !submitButton) {
  throw new Error("The sign-in form is incomplete.");
}
const username = form.elements.namedItem("username");
const password = form.elements.namedItem("password");
if (!(username instanceof HTMLInputElement) || !(password instanceof HTMLInputElement)) {
  throw new Error("The sign-in fields are incomplete.");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorMessage.hidden = true;
  submitButton.disabled = true;
  submitButton.textContent = "מתחברים...";
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: username.value,
        password: password.value,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "לא ניתן להתחבר כרגע.");
    window.location.assign("/");
  } catch (error) {
    errorMessage.textContent = error instanceof Error ? error.message : "לא ניתן להתחבר כרגע. נסו שוב.";
    errorMessage.hidden = false;
    submitButton.disabled = false;
    submitButton.textContent = "כניסה למערכת";
  }
});
