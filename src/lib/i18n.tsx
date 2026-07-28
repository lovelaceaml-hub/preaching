"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { getStoredLang, storeLang } from "./client";

export type Lang = "en" | "es";

const STRINGS = {
  en: {
    appName: "LV Preaching",
    navHome: "Home",
    navSignup: "Sign Up",
    navBoard: "Board",
    navLocations: "Locations",
    navMe: "My Sign-ups",
    homeTagline: "Prime Time Preaching · Mon–Thu · 4–8 PM",
    homeSignupsToday: "sign-ups today",
    homeLocationsToday: "locations covered today",
    homeSignupBtn: "Sign Up for Prime Time",
    homeBoardBtn: "View Today's Board",
    homeLocationsBtn: "Browse Preaching Locations",
    homeMeBtn: "My Sign-ups",
    stepDate: "Pick a day",
    stepPlace: "Pick a place",
    stepTime: "Pick your time",
    stepYou: "Who's preaching?",
    searchPlaceholder: "Search stores, plazas, streets…",
    yourName: "Your name",
    yourGroup: "Your group",
    slotTaken: "already here",
    needsPartner: "needs a partner",
    withYou: "joining",
    confirmBtn: "Confirm Sign-up",
    signedUp: "You're signed up!",
    signupAnother: "Sign up for another",
    viewBoard: "View the board",
    board: "Preaching Board",
    allRegions: "All regions",
    allGroups: "All groups",
    showEmpty: "Show locations with no sign-ups",
    hideEmpty: "Only locations with sign-ups",
    noSignups: "No sign-ups for this day yet.",
    beFirst: "Be the first — sign up!",
    total: "total",
    directory: "Preaching Locations",
    openMaps: "Map",
    mySignups: "My Sign-ups",
    upcoming: "Upcoming",
    cancel: "Cancel",
    cancelConfirm: "Cancel this sign-up?",
    noMine: "No upcoming sign-ups on this phone yet.",
    admin: "Admin",
    back: "Back",
    next: "Next",
    loading: "Loading…",
    slots: "slots",
    people: "people",
    inactive: "inactive",
    today: "Today",
    tomorrow: "Tomorrow",
    availTitle: "When can you preach?",
    availSubtitle:
      "Tap every time you're available — coordinators will send you where you're needed most.",
    availConfirm: "I'm available!",
    availDone: "You're on the list!",
    availDoneNote: "A coordinator will assign your location — check My Sign-ups to see where you're sent.",
    pickStore: "Want a specific store? Full sign-up",
    anywhere: "Anywhere — send me where I'm needed",
    awaiting: "Awaiting assignment",
    availablePool: "Available — awaiting assignment",
    dispatch: "Dispatch",
    assign: "Assign",
    unassign: "Unassign",
    assignTo: "Assign to a location",
    trafficLegend: "Foot traffic",
    uncoveredBusy: "busy spots with no team yet",
    alreadyAvailable: "available so far",
    youAreIn: "signed up",
  },
  es: {
    appName: "Predicación LV",
    navHome: "Inicio",
    navSignup: "Inscribirse",
    navBoard: "Tablero",
    navLocations: "Lugares",
    navMe: "Mis Turnos",
    homeTagline: "Predicación Prime Time · lun–jue · 4–8 PM",
    homeSignupsToday: "inscripciones hoy",
    homeLocationsToday: "lugares cubiertos hoy",
    homeSignupBtn: "Inscribirse para Prime Time",
    homeBoardBtn: "Ver el Tablero de Hoy",
    homeLocationsBtn: "Ver Lugares de Predicación",
    homeMeBtn: "Mis Turnos",
    stepDate: "Elige un día",
    stepPlace: "Elige un lugar",
    stepTime: "Elige tu horario",
    stepYou: "¿Quién predica?",
    searchPlaceholder: "Buscar tiendas, plazas, calles…",
    yourName: "Tu nombre",
    yourGroup: "Tu grupo",
    slotTaken: "ya inscritos",
    needsPartner: "necesita pareja",
    withYou: "contigo",
    confirmBtn: "Confirmar Inscripción",
    signedUp: "¡Estás inscrito!",
    signupAnother: "Inscribirse en otro",
    viewBoard: "Ver el tablero",
    board: "Tablero de Predicación",
    allRegions: "Todas las zonas",
    allGroups: "Todos los grupos",
    showEmpty: "Mostrar lugares sin inscripciones",
    hideEmpty: "Solo lugares con inscripciones",
    noSignups: "Aún no hay inscripciones para este día.",
    beFirst: "¡Sé el primero — inscríbete!",
    total: "total",
    directory: "Lugares de Predicación",
    openMaps: "Mapa",
    mySignups: "Mis Turnos",
    upcoming: "Próximos",
    cancel: "Cancelar",
    cancelConfirm: "¿Cancelar esta inscripción?",
    noMine: "Aún no hay turnos próximos en este teléfono.",
    admin: "Administrador",
    back: "Atrás",
    next: "Siguiente",
    loading: "Cargando…",
    slots: "turnos",
    people: "personas",
    inactive: "inactivo",
    today: "Hoy",
    tomorrow: "Mañana",
    availTitle: "¿Cuándo puedes predicar?",
    availSubtitle:
      "Toca los horarios en que estás disponible — los coordinadores te enviarán donde más se necesite.",
    availConfirm: "¡Estoy disponible!",
    availDone: "¡Estás en la lista!",
    availDoneNote: "Un coordinador te asignará un lugar — revisa Mis Turnos para ver a dónde vas.",
    pickStore: "¿Prefieres una tienda específica? Inscripción completa",
    anywhere: "Donde sea — envíenme donde haga falta",
    awaiting: "Esperando asignación",
    availablePool: "Disponibles — esperando asignación",
    dispatch: "Despacho",
    assign: "Asignar",
    unassign: "Quitar",
    assignTo: "Asignar a un lugar",
    trafficLegend: "Tráfico de personas",
    uncoveredBusy: "lugares concurridos sin equipo",
    alreadyAvailable: "disponibles hasta ahora",
    youAreIn: "inscrito",
  },
} as const;

export type StringKey = keyof (typeof STRINGS)["en"];

const LangContext = createContext<{
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (k: StringKey) => string;
}>({ lang: "en", setLang: () => {}, t: (k) => STRINGS.en[k] });

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  useEffect(() => setLangState(getStoredLang()), []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = (l: Lang) => {
    setLangState(l);
    storeLang(l);
  };
  const t = (k: StringKey) => STRINGS[lang][k];
  return <LangContext.Provider value={{ lang, setLang, t }}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}
