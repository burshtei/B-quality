"use strict";

const form = document.querySelector("#loginForm");
const errorMessage = document.querySelector("#loginError");
const submitButton = document.querySelector("#loginButton");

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
        username: form.elements.username.value,
        password: form.elements.password.value,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "לא ניתן להתחבר כרגע.");
    window.location.assign("/");
  } catch (error) {
    errorMessage.textContent = error.message || "לא ניתן להתחבר כרגע. נסו שוב.";
    errorMessage.hidden = false;
    submitButton.disabled = false;
    submitButton.textContent = "כניסה למערכת";
  }
});
