"use client";

// Small localStorage helpers for the member's identity on this phone.

const NAME_KEY = "preach.name";
const GROUP_KEY = "preach.group";
const TOKEN_KEY = "preach.token";
const LANG_KEY = "preach.lang";

export function getProfile(): { name: string; group: string } {
  if (typeof window === "undefined") return { name: "", group: "" };
  return {
    name: localStorage.getItem(NAME_KEY) ?? "",
    group: localStorage.getItem(GROUP_KEY) ?? "",
  };
}

export function saveProfile(name: string, group: string) {
  localStorage.setItem(NAME_KEY, name);
  localStorage.setItem(GROUP_KEY, group);
}

export function getDeviceToken(): string {
  if (typeof window === "undefined") return "";
  let token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    token = crypto.randomUUID();
    localStorage.setItem(TOKEN_KEY, token);
  }
  return token;
}

export function getStoredLang(): "en" | "es" {
  if (typeof window === "undefined") return "en";
  return localStorage.getItem(LANG_KEY) === "es" ? "es" : "en";
}

export function storeLang(lang: "en" | "es") {
  localStorage.setItem(LANG_KEY, lang);
}
