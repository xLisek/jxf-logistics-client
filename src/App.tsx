import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { supabase } from "./lib/supabase";
import "./App.css";

type Telemetry = Record<string, any>;

type DriverProfile = {
  id: string;
  email: string | null;
  role: string | null;
  status: string | null;
  created_at: string;
  platform_role: string | null;
  display_name: string | null;
};

type Job = {
  active?: boolean;
  cargo?: string;
  cargo_id?: string;
  cargo_loaded?: boolean;
  cargo_mass_kg?: number;
  destination_city?: string;
  destination_city_id?: string;
  destination_company?: string;
  destination_company_id?: string;
  income?: number;
  job_market_known?: string;
  planned_distance_km?: number;
  source_city?: string;
  source_city_id?: string;
  source_company?: string;
  source_company_id?: string;
};

type GameEvent = {
  name?: string;
  revenue?: number;
  earned_xp?: number;
  cargo_damage?: number;
  distance_km?: number;
  delivery_time?: number;
  cancel_penalty?: number;
  amount?: number;
  offence_known?: string;
  offence_raw?: string;
  receivedAt: string;
};

type HistoryOrder = {
  id?: string | number;
  driver_id?: string;
  source_city?: string;
  source_company?: string;
  destination_city?: string;
  destination_company?: string;
  cargo?: string;
  cargo_id?: string;
  cargo_mass_kg?: number;
  income?: number;
  planned_distance_km?: number;
  status?: string;
  game?: string;
  completed_at?: string;
  created_at?: string;
  telemetry_data?: Record<string, any>;
};

function formatNumber(value: number | undefined, digits = 0) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";

  return new Intl.NumberFormat("pl-PL", {
    maximumFractionDigits: digits,
  }).format(value);
}

function getEventName(name?: string) {
  const names: Record<string, string> = {
    job_delivered: "Dostawa zakończona",
    job_cancelled: "Zlecenie anulowane",
    player_fined: "Otrzymano mandat",
    tollgate_paid: "Opłacono bramkę",
    ferry_used: "Przeprawa promowa",
    train_used: "Przeprawa kolejowa",
    refuel_started: "Rozpoczęto tankowanie",
    refuel_ended: "Zakończono tankowanie",
    refuel_paid: "Opłacono tankowanie",
  };

  return name ? names[name] || name : "Zdarzenie z gry";
}

function getNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : null;
}

function formatDate(value?: string) {
  if (!value) return "Brak daty";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Brak daty";

  return new Intl.DateTimeFormat("pl-PL", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function getHistoryDistance(order: HistoryOrder) {
  const eventDistance = order.telemetry_data?.game_event?.distance_km;

  if (
    typeof eventDistance === "number" &&
    Number.isFinite(eventDistance)
  ) {
    return eventDistance;
  }

  return order.planned_distance_km;
}

/* LOGO JXF LOGISTICS */
function BrandLogo({ className = "" }: { className?: string }) {
  return (
    <img
      src="/JxF%20Logo.png"
      alt="JxF Logistics"
      className={`brand-logo-image ${className}`}
      draggable={false}
    />
  );
}

function App() {
  const [session, setSession] = useState<any>(null);
  const [activePage, setActivePage] = useState("dashboard");
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  /* KONTO KIEROWCY */
  const [driverProfile, setDriverProfile] = useState<DriverProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");

  /* USTAWIENIA KONTA */
  const [displayNameInput, setDisplayNameInput] = useState("");
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");

  const [ets2Running, setEts2Running] = useState(false);
  const [ets2Checking, setEts2Checking] = useState(true);
  const [telemetryConnected, setTelemetryConnected] = useState(false);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [telemetryError, setTelemetryError] = useState("");
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [lastUpdate, setLastUpdate] = useState("");
  const [lastGameEvent, setLastGameEvent] = useState<GameEvent | null>(null);

  const [deliverySyncStatus, setDeliverySyncStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [deliverySyncMessage, setDeliverySyncMessage] = useState("");

  /* HISTORIA TRAS */
  const [historyOrders, setHistoryOrders] = useState<HistoryOrder[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyPeriod, setHistoryPeriod] = useState("all");

  /* AKTUALIZACJE I INFORMACJE O APLIKACJI */
  const [appVersion, setAppVersion] = useState("0.1.0");
  const [availableUpdate, setAvailableUpdate] = useState<any>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateMessage, setUpdateMessage] = useState("Nie sprawdzono jeszcze aktualizacji.");
  const [updateError, setUpdateError] = useState("");

  const telemetryRef = useRef<Telemetry | null>(null);
  const processedDeliveryKeys = useRef<Set<string>>(new Set());
  const processingDeliveryKeys = useRef<Set<string>>(new Set());
  const registeredTruckKeys = useRef<Set<string>>(new Set());

  function navigateTo(page: string, targetId?: string) {
    setActivePage(page);

    if (page === "history") {
      void loadHistory();
    }

    if (page === "profile") {
      void loadDriverProfile();
    }

    if (targetId) {
      window.setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 50);
    } else {
      window.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    }
  }

  /* POBIERANIE PROFILU KIEROWCY */
  async function loadDriverProfile() {
    setProfileLoading(true);
    setProfileError("");

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw new Error(authError.message);
      if (!user) throw new Error("Brak zalogowanego użytkownika.");

      const { data, error: queryError } = await supabase
        .from("profiles")
        .select(
          "id, email, role, status, created_at, platform_role, display_name"
        )
        .eq("id", user.id)
        .maybeSingle();

      if (queryError) throw new Error(queryError.message);

      if (!data) {
        throw new Error("Nie znaleziono profilu użytkownika.");
      }

      setDriverProfile(data as DriverProfile);
      setDisplayNameInput(data.display_name || "");
    } catch (error) {
      console.error("Błąd pobierania profilu:", error);

      setProfileError(
        error instanceof Error
          ? error.message
          : "Nie udało się pobrać danych profilu."
      );
    } finally {
      setProfileLoading(false);
    }
  }

  /* POBIERANIE HISTORII Z SUPABASE */
  async function loadHistory() {
    setHistoryLoading(true);
    setHistoryError("");

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw new Error(authError.message);
      if (!user) throw new Error("Brak zalogowanego użytkownika.");

      const { data, error: queryError } = await supabase
        .from("orders")
        .select("*")
        .eq("driver_id", user.id)
        .eq("status", "completed")
        .order("completed_at", {
          ascending: false,
          nullsFirst: false,
        });

      if (queryError) throw new Error(queryError.message);

      setHistoryOrders((data || []) as HistoryOrder[]);
    } catch (error) {
      console.error("Błąd pobierania historii tras:", error);
      setHistoryError(
        error instanceof Error
          ? error.message
          : "Nie udało się pobrać historii tras."
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  async function syncCompletedDelivery(eventData: GameEvent) {
    const currentTelemetry = telemetryRef.current;
    const job = currentTelemetry?.job as Job | undefined;

    const deliveryKey = JSON.stringify({
      name: eventData.name,
      revenue: eventData.revenue,
      earned_xp: eventData.earned_xp,
      distance_km: eventData.distance_km,
      cargo_damage: eventData.cargo_damage,
      cargo: job?.cargo_id || job?.cargo,
      source: job?.source_city_id || job?.source_city,
      destination: job?.destination_city_id || job?.destination_city,
      source_company: job?.source_company,
      destination_company: job?.destination_company,
    });

    if (processedDeliveryKeys.current.has(deliveryKey)) {
      setDeliverySyncStatus("saved");
      setDeliverySyncMessage("Ta dostawa została już zapisana.");
      return;
    }

    if (processingDeliveryKeys.current.has(deliveryKey)) return;

    processingDeliveryKeys.current.add(deliveryKey);
    setDeliverySyncStatus("saving");
    setDeliverySyncMessage("Zapisywanie dostawy w JxF Logistics...");

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw new Error(authError.message);
      if (!user) throw new Error("Brak zalogowanego użytkownika.");

      const {
        data: membership,
        error: membershipError,
      } = await supabase
        .from("company_members")
        .select("company_id")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();

      if (membershipError) {
        throw new Error(
          `Nie udało się pobrać przypisania do firmy: ${membershipError.message}`
        );
      }

      if (!membership?.company_id) {
        throw new Error(
          "Twoje konto nie jest jeszcze przypisane do firmy JxF Logistics."
        );
      }

      const telemetryData =
        currentTelemetry?.data &&
        typeof currentTelemetry.data === "object"
          ? currentTelemetry.data
          : currentTelemetry;

      const orderData = {
        company_id: membership.company_id,
        driver_id: user.id,
        source_city: job?.source_city || job?.source_city_id || null,
        source_company: job?.source_company || null,
        destination_city:
          job?.destination_city || job?.destination_city_id || null,
        destination_company: job?.destination_company || null,
        cargo: job?.cargo || job?.cargo_id || null,
        cargo_id: job?.cargo_id || null,
        cargo_mass_kg: getNumberOrNull(job?.cargo_mass_kg),
        income:
          getNumberOrNull(eventData.revenue) ??
          getNumberOrNull(job?.income),
        planned_distance_km: getNumberOrNull(job?.planned_distance_km),
        status: "completed",
        game: "ets2",
        external_job_id: null,
        started_at: null,
        completed_at: new Date().toISOString(),
        telemetry_data: {
          source: "scs_telemetry_hub",
          game_event: {
            name: eventData.name,
            revenue: getNumberOrNull(eventData.revenue),
            earned_xp: getNumberOrNull(eventData.earned_xp),
            distance_km: getNumberOrNull(eventData.distance_km),
            cargo_damage: getNumberOrNull(eventData.cargo_damage),
            delivery_time: getNumberOrNull(eventData.delivery_time),
          },
          job: job || null,
          truck: currentTelemetry?.truck_spec || null,
          vehicle_data: telemetryData
            ? {
                speed_mps: getNumberOrNull(telemetryData.speed_mps),
                engine_rpm: getNumberOrNull(telemetryData.engine_rpm),
                fuel_liters: getNumberOrNull(telemetryData.fuel_liters),
                odometer_km: getNumberOrNull(telemetryData.odometer_km),
              }
            : null,
        },
      };

      const { error: insertError } = await supabase
        .from("orders")
        .insert(orderData);

      if (insertError) throw new Error(insertError.message);

      processedDeliveryKeys.current.add(deliveryKey);
      setDeliverySyncStatus("saved");
      setDeliverySyncMessage("Dostawa została zapisana w JxF Logistics.");

      void loadHistory();
    } catch (error) {
      console.error("Błąd synchronizacji dostawy:", error);
      setDeliverySyncStatus("error");
      setDeliverySyncMessage(
        error instanceof Error
          ? error.message
          : "Nie udało się zapisać dostawy."
      );
    } finally {
      processingDeliveryKeys.current.delete(deliveryKey);
    }
  }

  useEffect(() => {
    let active = true;

    getVersion()
      .then((version) => {
        if (active) setAppVersion(version);
      })
      .catch((error) => {
        console.warn("Nie udało się odczytać wersji aplikacji:", error);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) setError(error.message);
      setSession(data.session);
      setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session?.user?.id) {
      void loadHistory();
      void loadDriverProfile();
    } else {
      setHistoryOrders([]);
      setDriverProfile(null);
    }
  }, [session?.user?.id]);

  useEffect(() => {
    let active = true;

    async function checkEts2() {
      try {
        const running = await invoke<boolean>("is_ets2_running");

        if (active) {
          setEts2Running(running);
          setEts2Checking(false);
        }
      } catch (error) {
        console.error("Błąd wykrywania ETS2:", error);

        if (active) {
          setEts2Running(false);
          setEts2Checking(false);
        }
      }
    }

    checkEts2();
    const interval = window.setInterval(checkEts2, 2000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unlistenMessage: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;

    async function setupListeners() {
      try {
        unlistenMessage = await listen<Telemetry>(
          "telemetry-message",
          (event) => {
            if (!active) return;

            const payload = event.payload;

            if (payload?.type === "snapshot") {
            console.log(
  "JXF POSITION:",
  JSON.stringify(payload?.data?.placement, null, 2)
);
            telemetryRef.current = payload;
              setTelemetry(payload);
              setTelemetryConnected(true);
              setTelemetryError("");
              setLastUpdate(new Date().toLocaleTimeString("pl-PL"));
              setTelemetryLoading(false);
              return;
            }

            if (payload?.type === "event") {
              const eventData = payload.data;
              if (!eventData || typeof eventData !== "object") return;

              const name =
                typeof eventData.name === "string"
                  ? eventData.name
                  : "unknown";

              const receivedEvent: GameEvent = {
                ...eventData,
                name,
                receivedAt: new Date().toLocaleTimeString("pl-PL"),
              };

              setLastGameEvent(receivedEvent);
              setLastUpdate(new Date().toLocaleTimeString("pl-PL"));

              if (name === "job_delivered") {
                void syncCompletedDelivery(receivedEvent);
              }

              if (name === "job_delivered" || name === "job_cancelled") {
                const previous = telemetryRef.current;

                if (previous) {
                  const updated = {
                    ...previous,
                    job: {
                      ...previous.job,
                      active: false,
                    },
                  };

                  telemetryRef.current = updated;
                  setTelemetry(updated);
                }
              }
            }
          }
        );

        unlistenStatus = await listen<{ connected: boolean }>(
          "telemetry-stream-status",
          (event) => {
            if (!active) return;

            const connected = event.payload.connected === true;
            setTelemetryConnected(connected);

            if (connected) {
              setTelemetryError("");
            } else {
              setTelemetryError("Oczekiwanie na połączenie z wtyczką ETS2");
            }
          }
        );

        if (!active) {
          unlistenMessage?.();
          unlistenStatus?.();
        }
      } catch (error) {
        console.error("Nie udało się uruchomić nasłuchiwania telemetrii:", error);

        if (active) setTelemetryError(String(error));
      }
    }

    setupListeners();

    return () => {
      active = false;
      unlistenMessage?.();
      unlistenStatus?.();
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function getInitialTelemetry() {
      if (!ets2Running) {
        telemetryRef.current = null;
        setTelemetryConnected(false);
        setTelemetry(null);
        setTelemetryError("");
        setTelemetryLoading(false);
        setLastGameEvent(null);
        return;
      }

      setTelemetryLoading(true);

      try {
        const result = await invoke<Telemetry>("get_telemetry_snapshot");
        if (!active) return;

        telemetryRef.current = result;
        setTelemetry(result);
        setTelemetryConnected(true);
        setTelemetryError("");
        setLastUpdate(new Date().toLocaleTimeString("pl-PL"));
      } catch (error) {
        if (!active) return;
        setTelemetryError(String(error));
        setTelemetryConnected(false);
      } finally {
        if (active) setTelemetryLoading(false);
      }
    }

    getInitialTelemetry();

    return () => {
      active = false;
    };
  }, [ets2Running]);

  /* SYNCHRONIZACJA POZYCJI FLOTY Z SUPABASE */
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) return;

    let active = true;
    let interval: number | undefined;
    let syncing = false;

    async function startFleetSync() {
      try {
        const { data: membership, error: membershipError } =
          await supabase
            .from("company_members")
            .select("company_id")
            .eq("user_id", userId)
            .limit(1)
            .maybeSingle();

        if (membershipError) {
          throw new Error(
            `Nie udało się pobrać firmy kierowcy: ${membershipError.message}`
          );
        }

        if (!membership?.company_id) {
          console.warn(
            "JXF FLEET: konto nie ma przypisanej firmy w company_members."
          );
          return;
        }

        const companyId = membership.company_id;

        async function syncFleetPosition() {
          if (!active || syncing) return;

          syncing = true;

          try {
            console.log("JXF FLEET DIAGNOSTYKA:", {
  telemetryConnected,
  ets2Running,
  speedMps: telemetryRef.current?.data?.speed_mps,
  telemetryType: telemetryRef.current?.type,
});
            if (!telemetryConnected || !ets2Running) {
              const { error } = await supabase
                .from("fleet_positions")
                .update({
                  status: "offline",
                  speed: 0,
                  updated_at: new Date().toISOString(),
                })
                .eq("user_id", userId);

              if (error) throw error;

              console.info("JXF FLEET: kierowca offline.");
              return;
            }

            const currentTelemetry = telemetryRef.current;

            const data =
              currentTelemetry?.data &&
              typeof currentTelemetry.data === "object"
                ? currentTelemetry.data
                : currentTelemetry;

            const position = data?.placement?.position;

            const x = getNumberOrNull(position?.x);
            const y = getNumberOrNull(position?.y);
            const z = getNumberOrNull(position?.z);

            // Brak pola prędkości nie powinien blokować zapisu współrzędnych.
            const speedMps = getNumberOrNull(data?.speed_mps) ?? 0;

            if (x === null || y === null || z === null) {
              console.warn(
                "JXF FLEET: telemetria jest połączona, ale brak współrzędnych placement.position.",
                data
              );
              return;
            }

            const speedKmh = Math.abs(speedMps * 3.6);
            const status = speedKmh > 1 ? "in_transit" : "stopped";

            const { error } = await supabase
              .from("fleet_positions")
              .upsert(
                {
                  user_id: userId,
                  company_id: companyId,
                  x,
                  y,
                  z,
                  speed: speedKmh,
                  status,
                  updated_at: new Date().toISOString(),
                },
                {
                  onConflict: "user_id",
                }
              );

            if (error) {
              throw new Error(
                `Supabase odrzucił zapis pozycji: ${error.message}`
              );
            }

            console.info("JXF FLEET: pozycja zapisana.", {
              x,
              y,
              z,
              speed: speedKmh,
              status,
            });
          } catch (error) {
            console.error("JXF FLEET: błąd synchronizacji pozycji:", error);
          } finally {
            syncing = false;
          }
        }

        if (!active) return;

        await syncFleetPosition();

        if (active) {
          interval = window.setInterval(() => {
            void syncFleetPosition();
          }, 5000);
        }
      } catch (error) {
        console.error("JXF FLEET: nie udało się uruchomić synchronizacji:", error);
      }
    }

    void startFleetSync();

    return () => {
      active = false;

      if (interval !== undefined) {
        window.clearInterval(interval);
      }
    };
  }, [session?.user?.id, telemetryConnected, ets2Running]);

  /* AUTOMATYCZNE ROZPOZNAWANIE POJAZDU */
  useEffect(() => {
    const userId = session?.user?.id;

    if (!userId || !telemetryConnected || !ets2Running || !telemetry) {
      return;
    }

    const snapshotData =
      telemetry?.data && typeof telemetry.data === "object"
        ? telemetry.data
        : telemetry;

    const truckSpec = telemetry?.truck_spec ?? snapshotData?.truck_spec;
    const brand = typeof truckSpec?.brand === "string" ? truckSpec.brand.trim() : "";
    const truckId = typeof truckSpec?.id === "string" ? truckSpec.id : "";

    let model = typeof truckSpec?.name === "string" ? truckSpec.name.trim() : "";

    if (truckId === "vehicle.scania.r_2016") {
      model = "R 2016";
    }

    if (!brand || !model) return;

    const registrationKey = `${userId}:${truckId || brand + ":" + model}`;

    if (registeredTruckKeys.current.has(registrationKey)) return;
    registeredTruckKeys.current.add(registrationKey);

    async function registerTruck() {
      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError) throw authError;
        if (!user) throw new Error("Brak zalogowanego użytkownika.");

        const { data: membership, error: membershipError } = await supabase
          .from("company_members")
          .select("company_id")
          .eq("user_id", user.id)
          .limit(1)
          .maybeSingle();

        if (membershipError) throw membershipError;
        if (!membership?.company_id) {
          throw new Error("Nie znaleziono przypisania do firmy.");
        }

        const { data: existingTruck, error: existingError } = await supabase
          .from("vehicles")
          .select("id")
          .eq("company_id", membership.company_id)
          .eq("driver_id", user.id)
          .eq("brand", brand)
          .eq("model", model)
          .limit(1)
          .maybeSingle();

        if (existingError) throw existingError;

        if (existingTruck) {
          console.info("JXF VEHICLE: pojazd już istnieje we flocie.");
          return;
        }

        const odometer =
          typeof snapshotData?.odometer_km === "number" &&
          Number.isFinite(snapshotData.odometer_km)
            ? Math.max(0, Math.round(snapshotData.odometer_km))
            : 0;

        const driverName =
          driverProfile?.display_name || user.email || "Kierowca";

        const { error: insertError } = await supabase
          .from("vehicles")
          .insert({
            company_id: membership.company_id,
            type: "truck",
            brand,
            model,
            registration: null,
            mileage: odometer,
            status: "on_route",
            driver_id: user.id,
            driver: driverName,
          });

        if (insertError) throw insertError;

        console.info("JXF VEHICLE: dodano nowy pojazd do floty.", {
          brand,
          model,
          mileage: odometer,
        });
      } catch (error) {
        registeredTruckKeys.current.delete(registrationKey);
        console.error("JXF VEHICLE: błąd rejestracji pojazdu:", error);
      }
    }

    void registerTruck();
  }, [session?.user?.id, telemetry, telemetryConnected, ets2Running]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoginLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) setError(error.message);
    setLoginLoading(false);
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    setPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  async function saveDisplayName() {
    setSettingsSaving(true);
    setSettingsMessage("");
    setSettingsError("");

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw new Error(authError.message);
      if (!user) throw new Error("Brak zalogowanego użytkownika.");

      const { error: updateError } = await supabase
        .from("profiles")
        .update({
          display_name: displayNameInput.trim() || null,
        })
        .eq("id", user.id);

      if (updateError) throw new Error(updateError.message);

      await loadDriverProfile();
      setSettingsMessage("Nazwa wyświetlana została zapisana.");
    } catch (error) {
      setSettingsError(
        error instanceof Error ? error.message : "Nie udało się zapisać nazwy."
      );
    } finally {
      setSettingsSaving(false);
    }
  }

  async function changePassword() {
    setPasswordMessage("");
    setPasswordError("");

    if (newPassword.length < 8) {
      setPasswordError("Hasło musi mieć co najmniej 8 znaków.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError("Wprowadzone hasła nie są takie same.");
      return;
    }

    setPasswordSaving(true);

    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (updateError) throw new Error(updateError.message);

      setNewPassword("");
      setConfirmPassword("");
      setPasswordMessage("Hasło zostało zmienione.");
    } catch (error) {
      setPasswordError(
        error instanceof Error ? error.message : "Nie udało się zmienić hasła."
      );
    } finally {
      setPasswordSaving(false);
    }
  }

  async function checkForUpdates() {
    setUpdateChecking(true);
    setUpdateError("");
    setAvailableUpdate(null);
    setUpdateMessage("Sprawdzanie dostępności nowej wersji...");

    try {
      const update = await check();

      if (update) {
        setAvailableUpdate(update);
        setUpdateMessage(`Dostępna jest nowa wersja ${update.version}.`);
      } else {
        setUpdateMessage("Masz już najnowszą wersję aplikacji.");
      }
    } catch (error) {
      console.error("Błąd sprawdzania aktualizacji:", error);
      setUpdateError(
        error instanceof Error
          ? error.message
          : "Nie udało się sprawdzić aktualizacji."
      );
      setUpdateMessage("Nie udało się sprawdzić dostępności aktualizacji.");
    } finally {
      setUpdateChecking(false);
    }
  }

  async function installUpdate() {
    if (!availableUpdate) return;

    setUpdateInstalling(true);
    setUpdateError("");
    setUpdateMessage(`Pobieranie i instalowanie wersji ${availableUpdate.version}...`);

    try {
      await availableUpdate.downloadAndInstall();
      setUpdateMessage("Aktualizacja została zainstalowana. Ponowne uruchamianie aplikacji...");
      await relaunch();
  } catch (error) {
  console.error("Błąd instalowania aktualizacji:", error);

  const errorDetails =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === "string"
        ? error
        : JSON.stringify(error) ?? String(error);

  setUpdateError(errorDetails);
  setUpdateMessage("Instalowanie aktualizacji nie powiodło się.");
} finally {
  setUpdateInstalling(false);
}
  }

  if (loading) {
    return (
      <div className="loading-screen">
        <BrandLogo />
        <div className="loading-copy">
          <strong>JxF Logistics</strong>
          <span>Uruchamianie aplikacji...</span>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <main className="login-screen">
        <div className="login-glow login-glow-one" />
        <div className="login-glow login-glow-two" />

        <section className="login-card">
          <div className="login-brand">
            <BrandLogo />
            <div>
              <strong>JxF Logistics</strong>
              <span>DRIVER CLIENT</span>
            </div>
          </div>

          <div className="login-heading">
            <span className="eyebrow">STREFA KIEROWCY</span>
            <h1>Witaj ponownie.</h1>
            <p>Zaloguj się, aby połączyć aplikację ze swoim kontem firmowym.</p>
          </div>

          <form onSubmit={handleLogin} className="login-form">
            <label htmlFor="email">Adres e-mail</label>
            <input
              id="email"
              type="email"
              placeholder="twoj@email.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="username"
              required
            />

            <label htmlFor="password">Hasło</label>
            <input
              id="password"
              type="password"
              placeholder="Wprowadź hasło"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />

            {error && <div className="login-error">{error}</div>}

            <button type="submit" disabled={loginLoading}>
              <span>{loginLoading ? "Logowanie..." : "Zaloguj się"}</span>
              <span className="button-arrow">→</span>
            </button>
          </form>

          <div className="login-secure">
            <span className="status-dot green" />
            Bezpieczne połączenie z JxF Logistics
          </div>
        </section>

        <div className="login-bottom">
          <span>© 2026 JxF Logistics</span>
          <span>CLIENT VERSION {appVersion}</span>
        </div>
      </main>
    );
  }

  const userEmail = session.user.email || "Kierowca";
  const initial = userEmail.charAt(0).toUpperCase();

  const ets2Status = ets2Checking
    ? "Sprawdzanie"
    : ets2Running
      ? "Uruchomiono"
      : "Wyłączono";

  const telemetryStatus =
    telemetryLoading && !telemetryConnected
      ? "Łączenie"
      : telemetryConnected
        ? "Połączono"
        : ets2Running
          ? "Brak telemetrii"
          : "Oczekiwanie";

  const telemetryData =
    telemetry?.data && typeof telemetry.data === "object"
      ? (telemetry.data as Telemetry)
      : telemetry;

  const job = telemetry?.job as Job | undefined;
  const hasActiveJob = telemetryConnected && job?.active === true;

  const number = (key: string) => {
    const value = telemetryData?.[key];
    return typeof value === "number" && Number.isFinite(value)
      ? value
      : undefined;
  };

  const speed = number("speed_mps");
  const speedKmh =
    speed === undefined
      ? undefined
      : Math.abs(speed * 3.6) < 1
        ? 0
        : speed * 3.6;

  const rpm = number("engine_rpm");
  const fuel = number("fuel_liters");
  const adblue = number("adblue_liters");
  const range = number("fuel_range_km");
  const odometer = number("odometer_km");
  const battery = number("battery_voltage");
  const gear = number("displayed_gear");
  const fuelAverage = number("fuel_average_consumption");

  const truck = telemetry?.truck_spec;
  const truckName =
    [truck?.brand, truck?.name].filter(Boolean).join(" ") || "Ciężarówka";

  const fuelCapacity =
    typeof truck?.fuel_capacity_liters === "number"
      ? truck.fuel_capacity_liters
      : undefined;

  const adblueCapacity =
    typeof truck?.adblue_capacity_liters === "number"
      ? truck.adblue_capacity_liters
      : undefined;

  const fuelPercent =
    fuel !== undefined && fuelCapacity
      ? Math.min(100, Math.max(0, (fuel / fuelCapacity) * 100))
      : undefined;

  const adbluePercent =
    adblue !== undefined && adblueCapacity
      ? Math.min(100, Math.max(0, (adblue / adblueCapacity) * 100))
      : undefined;

  const cargoNames: Record<string, string> = {
    scrap_metals: "Złom",
  };

  const cityNames: Record<string, string> = {
    athens: "Ateny",
    heraklion: "Heraklion",
  };

  const cargoName = job?.cargo_id
    ? cargoNames[job.cargo_id] || job.cargo || job.cargo_id
    : job?.cargo || "Ładunek";

  const sourceCity = job?.source_city_id
    ? cityNames[job.source_city_id] || job.source_city || job.source_city_id
    : job?.source_city || "—";

  const destinationCity = job?.destination_city_id
    ? cityNames[job.destination_city_id] ||
      job.destination_city ||
      job.destination_city_id
    : job?.destination_city || "—";

  const deliverySyncLabel = {
    idle: "Oczekiwanie",
    saving: "Zapisywanie",
    saved: "Zapisano",
    error: "Błąd zapisu",
  }[deliverySyncStatus];

  const telemetryColor = telemetryConnected ? "green" : "red";

  /* FILTROWANIE HISTORII */
  const normalizedSearch = historySearch.trim().toLocaleLowerCase("pl-PL");

  const filteredHistory = historyOrders.filter((order) => {
    const searchText = [
      order.source_city,
      order.source_company,
      order.destination_city,
      order.destination_company,
      order.cargo,
      order.cargo_id,
      order.game,
    ]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase("pl-PL");

    const matchesSearch =
      !normalizedSearch || searchText.includes(normalizedSearch);

    const dateValue = order.completed_at || order.created_at;
    const orderDate = dateValue ? new Date(dateValue).getTime() : 0;
    const now = Date.now();

    let matchesPeriod = true;

    if (historyPeriod === "7") {
      matchesPeriod =
        orderDate > 0 && orderDate >= now - 7 * 24 * 60 * 60 * 1000;
    } else if (historyPeriod === "30") {
      matchesPeriod =
        orderDate > 0 && orderDate >= now - 30 * 24 * 60 * 60 * 1000;
    } else if (historyPeriod === "90") {
      matchesPeriod =
        orderDate > 0 && orderDate >= now - 90 * 24 * 60 * 60 * 1000;
    }

    return matchesSearch && matchesPeriod;
  });

  const totalHistoryIncome = filteredHistory.reduce(
    (total, order) =>
      total + (typeof order.income === "number" ? order.income : 0),
    0
  );

  const totalHistoryDistance = filteredHistory.reduce(
    (total, order) => total + (getHistoryDistance(order) || 0),
    0
  );

  const breadcrumbTitle =
    activePage === "order"
      ? "Aktualne zlecenie"
      : activePage === "history"
        ? "Historia tras"
        : activePage === "profile"
          ? "Konto kierowcy"
          : activePage === "settings"
            ? "Ustawienia"
            : activePage === "about"
              ? "O aplikacji"
              : "Panel główny";

  const pageTitle =
    activePage === "order"
      ? "Aktualne zlecenie"
      : activePage === "history"
        ? "Historia tras"
        : activePage === "profile"
          ? "Konto kierowcy"
          : activePage === "settings"
            ? "Ustawienia"
            : activePage === "about"
              ? "O aplikacji"
              : "Panel kierowcy";

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandLogo />
          <div className="brand-copy">
            <strong>JxF Logistics</strong>
            <span>DRIVER CLIENT</span>
          </div>
        </div>

        <div className="sidebar-caption">NAWIGACJA</div>

        <nav className="sidebar-nav">
          <button
            className={`nav-item ${activePage === "dashboard" ? "active" : ""}`}
            onClick={() => navigateTo("dashboard")}
          >
            <span className="nav-symbol">▦</span>
            <span>Panel główny</span>
            {activePage === "dashboard" && <span className="nav-active-mark" />}
          </button>

          <button
            className={`nav-item ${activePage === "order" ? "active" : ""}`}
            onClick={() => navigateTo("order", "current-order")}
          >
            <span className="nav-symbol">⇄</span>
            <span>Aktualne zlecenie</span>
            {activePage === "order" && <span className="nav-active-mark" />}
          </button>

          <button
            className={`nav-item ${activePage === "history" ? "active" : ""}`}
            onClick={() => navigateTo("history")}
          >
            <span className="nav-symbol">▤</span>
            <span>Historia tras</span>
            {activePage === "history" && <span className="nav-active-mark" />}
          </button>

          <button
            className={`nav-item ${activePage === "profile" ? "active" : ""}`}
            onClick={() => navigateTo("profile")}
          >
            <span className="nav-symbol">♙</span>
            <span>Konto kierowcy</span>
            {activePage === "profile" && <span className="nav-active-mark" />}
          </button>
        </nav>

        <div className="sidebar-caption sidebar-caption-settings">
          APLIKACJA
        </div>

        <nav className="sidebar-nav">
          <button
            className={`nav-item ${activePage === "settings" ? "active" : ""}`}
            onClick={() => navigateTo("settings")}
          >
            <span className="nav-symbol">⚙</span>
            <span>Ustawienia</span>
            {activePage === "settings" && <span className="nav-active-mark" />}
          </button>

          <button
            className={`nav-item ${activePage === "about" ? "active" : ""}`}
            onClick={() => navigateTo("about")}
          >
            <span className="nav-symbol">ⓘ</span>
            <span>O aplikacji</span>
            {activePage === "about" && <span className="nav-active-mark" />}
          </button>
        </nav>

        <div className="sidebar-spacer" />

        <div className="sidebar-game">
          <div className="game-mini-icon">ETS2</div>
          <div>
            <strong>Euro Truck Simulator 2</strong>
            <span>
              <i className={`status-dot ${ets2Running ? "green" : "red"}`} />
              {ets2Running ? "Gra uruchomiona" : "Gra wyłączona"}
            </span>
          </div>
        </div>

        <div className="sidebar-profile">
          <div className="avatar">{initial}</div>
          <div className="profile-copy">
            <strong>{userEmail}</strong>
            <span>Połączone konto</span>
          </div>
          <button
            className="logout-icon"
            onClick={handleLogout}
            title="Wyloguj się"
            aria-label="Wyloguj się"
          >
            ↗
          </button>
        </div>

        <div className="sidebar-version">
          JxF Logistics Client <span>v{appVersion}</span>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="topbar-heading">
            <div className="breadcrumb">
              JxF Logistics <span>/</span> {breadcrumbTitle}
            </div>
            <h1>{pageTitle}</h1>
          </div>

          <div className="topbar-actions">
            <div className={`connection-pill ${telemetryConnected ? "online" : "offline"}`}>
              <span className="status-dot" />
              {telemetryConnected ? "Telemetria aktywna" : "Telemetria offline"}
            </div>
            <div className="topbar-user">
              <div className="avatar">{initial}</div>
              <div>
                <strong>{userEmail}</strong>
                <span>Konto JxF</span>
              </div>
            </div>
          </div>
        </header>

        <div className="page-content">
          {activePage === "settings" ? (
            <>
              <section className="welcome-banner">
                <div className="welcome-content">
                  <span className="eyebrow">PERSONALIZACJA KONTA</span>
                  <h2>Zarządzaj swoim kontem.</h2>
                  <p>
                    Tutaj zmienisz dane profilu i zabezpieczenia swojego konta
                    JxF Logistics.
                  </p>
                  <div className="welcome-status">
                    <span className="status-dot green" />
                    Ustawienia konta kierowcy
                  </div>
                </div>
                <div className="welcome-art">
                  <div className="welcome-ring ring-one" />
                  <div className="welcome-ring ring-two" />
                  <BrandLogo className="welcome-logo-image" />
                  <span className="welcome-art-caption">SETTINGS</span>
                </div>
              </section>

              <div className="section-title section-title-spaced">
                <div>
                  <span className="eyebrow">TWOJE KONTO</span>
                  <h2>Ustawienia profilu</h2>
                  <p>Zarządzaj informacjami i danymi logowania</p>
                </div>
              </div>

              <section className="history-panel settings-panel">
                <div className="history-panel-heading">
                  <div>
                    <span className="eyebrow">DANE UŻYTKOWNIKA</span>
                    <h3>Informacje profilowe</h3>
                    <p>Zmień nazwę, która będzie wyświetlana w aplikacji</p>
                  </div>
                </div>

                <div className="settings-avatar-row">
                  <div className="profile-large-avatar">
                    {(displayNameInput || userEmail).charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <strong>{displayNameInput || "Użytkownik JxF"}</strong>
                    <span>{userEmail}</span>
                    <small>Zdjęcia profilowe dodamy w kolejnym etapie.</small>
                  </div>
                </div>

                <form
                  className="settings-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveDisplayName();
                  }}
                >
                  <label htmlFor="settings-display-name">Nazwa wyświetlana</label>
                  <input
                    id="settings-display-name"
                    type="text"
                    value={displayNameInput}
                    onChange={(event) => setDisplayNameInput(event.target.value)}
                    placeholder="Wpisz nazwę wyświetlaną"
                    maxLength={40}
                  />
                  {settingsError && (
                    <div className="settings-feedback error">{settingsError}</div>
                  )}
                  {settingsMessage && (
                    <div className="settings-feedback success">{settingsMessage}</div>
                  )}
                  <button
                    className="settings-save-button"
                    type="submit"
                    disabled={settingsSaving}
                  >
                    {settingsSaving ? "Zapisywanie..." : "Zapisz zmiany"}
                  </button>
                </form>
              </section>

              <section className="history-panel settings-panel">
                <div className="history-panel-heading">
                  <div>
                    <span className="eyebrow">BEZPIECZEŃSTWO</span>
                    <h3>Zmiana hasła</h3>
                    <p>Ustaw nowe hasło do swojego konta JxF Logistics</p>
                  </div>
                </div>
                <form
                  className="settings-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void changePassword();
                  }}
                >
                  <label htmlFor="settings-new-password">Nowe hasło</label>
                  <input
                    id="settings-new-password"
                    type="password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    placeholder="Wprowadź nowe hasło"
                    autoComplete="new-password"
                    required
                  />
                  <label htmlFor="settings-confirm-password">Powtórz nowe hasło</label>
                  <input
                    id="settings-confirm-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Wpisz ponownie nowe hasło"
                    autoComplete="new-password"
                    required
                  />
                  {passwordError && (
                    <div className="settings-feedback error">{passwordError}</div>
                  )}
                  {passwordMessage && (
                    <div className="settings-feedback success">{passwordMessage}</div>
                  )}
                  <button
                    className="settings-save-button"
                    type="submit"
                    disabled={passwordSaving}
                  >
                    {passwordSaving ? "Zmienianie hasła..." : "Zmień hasło"}
                  </button>
                </form>
              </section>

              <section className="history-panel settings-panel settings-logout-panel">
                <div>
                  <span className="eyebrow">SESJA</span>
                  <h3>Wyloguj się</h3>
                  <p>Zakończ bieżącą sesję na tym urządzeniu.</p>
                </div>
                <button
                  className="settings-logout-button"
                  onClick={() => void handleLogout()}
                >
                  Wyloguj się
                </button>
              </section>
            </>
          ) : activePage === "about" ? (
            <>
              <section className="welcome-banner">
                <div className="welcome-content">
                  <span className="eyebrow">JXF LOGISTICS CLIENT</span>
                  <h2>O aplikacji.</h2>
                  <p>
                    Informacje o wersji programu oraz aktualizacjach klienta kierowcy.
                  </p>
                  <div className="welcome-status">
                    <span className="status-dot green" />
                    Aplikacja desktopowa JxF Logistics
                  </div>
                </div>
                <div className="welcome-art">
                  <div className="welcome-ring ring-one" />
                  <div className="welcome-ring ring-two" />
                  <BrandLogo className="welcome-logo-image" />
                  <span className="welcome-art-caption">ABOUT</span>
                </div>
              </section>

              <div className="section-title section-title-spaced">
                <div>
                  <span className="eyebrow">INFORMACJE</span>
                  <h2>Wersja i aktualizacje</h2>
                  <p>Kontroluj wersję programu i pobieraj dostępne wydania.</p>
                </div>
              </div>

              <section className="history-panel settings-panel">
                <div className="history-panel-heading">
                  <div>
                    <span className="eyebrow">AKTUALNA WERSJA</span>
                    <h3>JxF Logistics Client</h3>
                    <p>Oficjalna aplikacja dla kierowców JxF Logistics.</p>
                  </div>
                  <span className="history-completed-badge">
                    <span className="status-dot green" />
                    ZAINSTALOWANA
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "20px", flexWrap: "wrap", padding: "18px 0" }}>
                  <div>
                    <span className="eyebrow">NUMER WERSJI</span>
                    <div style={{ fontSize: "32px", fontWeight: 800, letterSpacing: "-1px", marginTop: "5px" }}>
                      v{appVersion}
                    </div>
                    <p style={{ margin: "6px 0 0", color: "var(--text-muted, #8b93a5)" }}>
                      Windows · JxF Logistics
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                    <button
                      className="history-refresh-button"
                      type="button"
                      onClick={() => void checkForUpdates()}
                      disabled={updateChecking || updateInstalling}
                    >
                      {updateChecking ? "Sprawdzanie..." : "Sprawdź aktualizacje"}
                    </button>
                    {availableUpdate && (
                      <button
                        className="settings-save-button"
                        type="button"
                        onClick={() => void installUpdate()}
                        disabled={updateInstalling || updateChecking}
                      >
                        {updateInstalling ? "Instalowanie..." : `Zainstaluj ${availableUpdate.version}`}
                      </button>
                    )}
                  </div>
                </div>

                <div className="diagnostic-row" style={{ padding: "14px 0", borderTop: "1px solid var(--border, rgba(255,255,255,.08))" }}>
                  <span>Status aktualizacji</span>
                  <strong>{updateInstalling ? "Instalowanie" : updateChecking ? "Sprawdzanie" : availableUpdate ? "Dostępna nowa wersja" : "Gotowość"}</strong>
                </div>
                <p style={{ margin: "12px 0 0", color: "var(--text-muted, #8b93a5)" }}>
                  {updateMessage}
                </p>
                {updateError && (
                  <div className="history-error" style={{ marginTop: "14px" }}>
                    <strong>Problem z aktualizacją</strong>
                    <span>{updateError}</span>
                  </div>
                )}
              </section>

              <section className="history-panel settings-panel">
                <div className="history-panel-heading">
                  <div>
                    <span className="eyebrow">INFORMACJE O WYDANIU</span>
                    <h3>JxF Logistics</h3>
                    <p>
                      Klient synchronizuje ukończone dostawy z systemem JxF Logistics
                      i odbiera dane z Euro Truck Simulator 2.
                    </p>
                  </div>
                </div>
                <div className="history-order-details profile-details">
                  <div>
                    <span>PRODUKT</span>
                    <strong>JxF Logistics Client</strong>
                  </div>
                  <div>
                    <span>PLATFORMA</span>
                    <strong>Windows 64-bit</strong>
                  </div>
                  <div>
                    <span>INTEGRACJA</span>
                    <strong>Euro Truck Simulator 2</strong>
                  </div>
                  <div>
                    <span>AKTUALIZACJE</span>
                    <strong>Automatyczne przez aplikację</strong>
                  </div>
                </div>
              </section>
            </>
          ) : activePage === "history" ? (
            <>
              <section className="welcome-banner">
                <div className="welcome-content">
                  <span className="eyebrow">CENTRUM KIEROWCY</span>
                  <h2>Twoje wykonane trasy.</h2>
                  <p>
                    Wszystkie zakończone dostawy zapisane na Twoim koncie
                    JxF Logistics.
                  </p>
                  <div className="welcome-status">
                    <span className="status-dot green" />
                    Historia synchronizowana z Supabase
                  </div>
                </div>
                <div className="welcome-art">
                  <div className="welcome-ring ring-one" />
                  <div className="welcome-ring ring-two" />
                  <BrandLogo className="welcome-logo-image" />
                  <span className="welcome-art-caption">LOGISTICS</span>
                </div>
              </section>

              <div className="section-title section-title-spaced">
                <div>
                  <span className="eyebrow">ARCHIWUM TRANSPORTÓW</span>
                  <h2>Historia tras</h2>
                  <p>Lista ukończonych zleceń przypisanych do Twojego konta</p>
                </div>

                <button
                  className="history-refresh-button"
                  onClick={() => void loadHistory()}
                  disabled={historyLoading}
                >
                  <span>{historyLoading ? "↻" : "⟳"}</span>
                  {historyLoading ? "Odświeżanie..." : "Odśwież historię"}
                </button>
              </div>

              <section className="history-stats-grid">
                <article className="status-card">
                  <div className="status-card-top">
                    <div className="status-icon orange">▤</div>
                    <span className="status-tag tag-green">ZLECENIA</span>
                  </div>
                  <span className="status-card-label">LICZBA DOSTAW</span>
                  <strong className="status-card-value">
                    {formatNumber(filteredHistory.length)}
                  </strong>
                  <p>Liczba pozycji w aktualnym widoku</p>
                </article>

                <article className="status-card">
                  <div className="status-card-top">
                    <div className="status-icon blue">↗</div>
                    <span className="status-tag tag-green">DYSTANS</span>
                  </div>
                  <span className="status-card-label">PRZEJECHANY DYSTANS</span>
                  <strong className="status-card-value">
                    {formatNumber(totalHistoryDistance, 1)} km
                  </strong>
                  <p>Suma dystansów zapisanych w dostawach</p>
                </article>

                <article className="status-card">
                  <div className="status-card-top">
                    <div className="status-icon purple"> zł </div>
                    <span className="status-tag tag-green">PRZYCHÓD</span>
                  </div>
                  <span className="status-card-label">ŁĄCZNY ZAROBEK</span>
                  <strong className="status-card-value">
                    {formatNumber(totalHistoryIncome)} zł
                  </strong>
                  <p>Suma wynagrodzeń z widocznych dostaw</p>
                </article>
              </section>

              <section className="history-panel">
                <div className="history-panel-heading">
                  <div>
                    <span className="eyebrow">TWOJE TRANSPORTY</span>
                    <h3>Ukończone dostawy</h3>
                    <p>
                      Wyświetlane są wyłącznie dostawy przypisane do
                      zalogowanego kierowcy.
                    </p>
                  </div>
                  <span className="history-count">
                    {filteredHistory.length} wyników
                  </span>
                </div>

                <div className="history-toolbar">
                  <div className="history-search">
                    <span>⌕</span>
                    <input
                      type="text"
                      placeholder="Szukaj miasta, firmy lub ładunku..."
                      value={historySearch}
                      onChange={(event) => setHistorySearch(event.target.value)}
                    />
                    {historySearch && (
                      <button
                        type="button"
                        onClick={() => setHistorySearch("")}
                        aria-label="Wyczyść wyszukiwanie"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  <select
                    className="history-period-select"
                    value={historyPeriod}
                    onChange={(event) => setHistoryPeriod(event.target.value)}
                  >
                    <option value="all">Cała historia</option>
                    <option value="7">Ostatnie 7 dni</option>
                    <option value="30">Ostatnie 30 dni</option>
                    <option value="90">Ostatnie 90 dni</option>
                  </select>
                </div>

                {historyError && (
                  <div className="history-error">
                    <strong>Nie udało się pobrać historii tras</strong>
                    <span>{historyError}</span>
                    <button onClick={() => void loadHistory()}>
                      Spróbuj ponownie
                    </button>
                  </div>
                )}

                {historyLoading && historyOrders.length === 0 ? (
                  <div className="history-empty">
                    <div className="history-empty-icon">↻</div>
                    <h3>Pobieranie historii tras</h3>
                    <p>Łączę się z bazą danych JxF Logistics...</p>
                  </div>
                ) : !historyError && filteredHistory.length === 0 ? (
                  <div className="history-empty">
                    <div className="history-empty-icon">▤</div>
                    <h3>
                      {historyOrders.length === 0
                        ? "Nie masz jeszcze ukończonych tras"
                        : "Nie znaleziono pasujących tras"}
                    </h3>
                    <p>
                      {historyOrders.length === 0
                        ? "Kiedy zakończysz dostawę w ETS2, zostanie ona automatycznie zapisana i pojawi się tutaj."
                        : "Zmień wyszukiwaną frazę lub wybierz inny okres."}
                    </p>
                    {historySearch && (
                      <button
                        className="history-clear-button"
                        onClick={() => setHistorySearch("")}
                      >
                        Wyczyść wyszukiwanie
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="history-list">
                    {filteredHistory.map((order, index) => {
                      const distance = getHistoryDistance(order);
                      const completedDate =
                        order.completed_at || order.created_at;

                      return (
                        <article
                          className="history-order-card"
                          key={order.id ?? `${completedDate}-${index}`}
                        >
                          <div className="history-order-top">
                            <div className="history-order-date">
                              <span className="history-order-icon">✓</span>
                              <div>
                                <strong>{formatDate(completedDate)}</strong>
                                <span>
                                  {order.game?.toUpperCase() || "ETS2"} ·
                                  Ukończona dostawa
                                </span>
                              </div>
                            </div>
                            <span className="history-completed-badge">
                              <span className="status-dot green" />
                              ZAKOŃCZONA
                            </span>
                          </div>

                          <div className="history-route">
                            <div className="history-route-point">
                              <span className="history-route-dot start-dot" />
                              <div>
                                <small>MIEJSCE ZAŁADUNKU</small>
                                <strong>{order.source_city || "—"}</strong>
                                <span>{order.source_company || "—"}</span>
                              </div>
                            </div>

                            <div className="history-route-line">
                              <span>🚛</span>
                            </div>

                            <div className="history-route-point">
                              <span className="history-route-dot end-dot" />
                              <div>
                                <small>MIEJSCE ROZŁADUNKU</small>
                                <strong>{order.destination_city || "—"}</strong>
                                <span>{order.destination_company || "—"}</span>
                              </div>
                            </div>
                          </div>

                          <div className="history-order-details">
                            <div>
                              <span>ŁADUNEK</span>
                              <strong>
                                {order.cargo || order.cargo_id || "—"}
                              </strong>
                            </div>
                            <div>
                              <span>MASA ŁADUNKU</span>
                              <strong>
                                {typeof order.cargo_mass_kg === "number"
                                  ? `${formatNumber(order.cargo_mass_kg / 1000, 1)} t`
                                  : "—"}
                              </strong>
                            </div>
                            <div>
                              <span>DYSTANS</span>
                              <strong>
                                {formatNumber(distance, 1)} km
                              </strong>
                            </div>
                            <div className="history-order-income">
                              <span>WYNAGRODZENIE</span>
                              <strong>
                                {formatNumber(order.income)} zł
                              </strong>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          ) : activePage === "profile" ? (
            <>
              <section className="welcome-banner">
                <div className="welcome-content">
                  <span className="eyebrow">STREFA UŻYTKOWNIKA</span>
                  <h2>Twoje konto JxF.</h2>
                  <p>
                    Sprawdzaj informacje i status swojego konta kierowcy
                    w JxF Logistics.
                  </p>
                  <div className="welcome-status">
                    <span className="status-dot green" />
                    Profil połączony z platformą JxF Logistics
                  </div>
                </div>

                <div className="welcome-art">
                  <div className="welcome-ring ring-one" />
                  <div className="welcome-ring ring-two" />
                  <BrandLogo className="welcome-logo-image" />
                  <span className="welcome-art-caption">DRIVER PROFILE</span>
                </div>
              </section>

              <div className="section-title section-title-spaced">
                <div>
                  <span className="eyebrow">TWOJE INFORMACJE</span>
                  <h2>Profil kierowcy</h2>
                  <p>Dane przypisane do Twojego konta</p>
                </div>

                <button
                  className="history-refresh-button"
                  onClick={() => void loadDriverProfile()}
                  disabled={profileLoading}
                >
                  <span>{profileLoading ? "↻" : "⟳"}</span>
                  {profileLoading ? "Odświeżanie..." : "Odśwież profil"}
                </button>
              </div>

              {profileError && (
                <div className="history-error">
                  <strong>Nie udało się pobrać profilu</strong>
                  <span>{profileError}</span>
                  <button onClick={() => void loadDriverProfile()}>
                    Spróbuj ponownie
                  </button>
                </div>
              )}

              {profileLoading && !driverProfile ? (
                <div className="history-empty">
                  <div className="history-empty-icon">↻</div>
                  <h3>Pobieranie profilu</h3>
                  <p>Łączę się z bazą danych JxF Logistics...</p>
                </div>
              ) : driverProfile ? (
                <>
                  <section className="history-panel">
                    <div className="history-panel-heading">
                      <div>
                        <span className="eyebrow">INFORMACJE O UŻYTKOWNIKU</span>
                        <h3>Twoje konto</h3>
                        <p>
                          Dane pobrane bezpośrednio z platformy JxF Logistics
                        </p>
                      </div>

                      <span className="history-completed-badge">
                        <span className="status-dot green" />
                        POŁĄCZONO
                      </span>
                    </div>

                    <div className="profile-overview">
                      <div className="profile-large-avatar">
                        {(driverProfile.display_name || driverProfile.email || "K")
                          .charAt(0)
                          .toUpperCase()}
                      </div>

                      <div className="profile-overview-copy">
                        <span className="eyebrow">KONTO KIEROWCY</span>
                        <h2>
                          {driverProfile.display_name || "Użytkownik JxF"}
                        </h2>
                        <p>{driverProfile.email || userEmail}</p>
                      </div>
                    </div>

                    <div className="history-order-details profile-details">
                      <div>
                        <span>ADRES E-MAIL</span>
                        <strong>{driverProfile.email || "—"}</strong>
                      </div>

                      <div>
                        <span>NAZWA WYŚWIETLANA</span>
                        <strong>{driverProfile.display_name || "Nie ustawiono"}</strong>
                      </div>

                      <div>
                        <span>ROLA</span>
                        <strong>{driverProfile.role || "Nie przypisano"}</strong>
                      </div>

                      <div>
                        <span>ROLA PLATFORMY</span>
                        <strong>{driverProfile.platform_role || "Nie przypisano"}</strong>
                      </div>

                      <div>
                        <span>STATUS KONTA</span>
                        <strong>{driverProfile.status || "Nieznany"}</strong>
                      </div>

                      <div>
                        <span>DATA UTWORZENIA</span>
                        <strong>{formatDate(driverProfile.created_at)}</strong>
                      </div>
                    </div>
                  </section>

                  <section className="history-panel profile-id-panel">
                    <div className="history-panel-heading">
                      <div>
                        <span className="eyebrow">IDENTYFIKACJA</span>
                        <h3>Identyfikator użytkownika</h3>
                        <p>
                          Unikalny identyfikator Twojego konta w systemie
                        </p>
                      </div>
                    </div>

                    <div className="profile-id-value">
                      <code>{driverProfile.id}</code>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(driverProfile.id);
                        }}
                      >
                        Kopiuj ID
                      </button>
                    </div>
                  </section>
                </>
              ) : (
                <div className="history-empty">
                  <div className="history-empty-icon">♙</div>
                  <h3>Nie znaleziono profilu</h3>
                  <p>
                    Nie udało się odnaleźć danych Twojego konta w tabeli profiles.
                  </p>
                </div>
              )}
            </>
          ) : (
            <>
              <section className="welcome-banner">
                <div className="welcome-content">
                  <span className="eyebrow">CENTRUM KIEROWCY</span>
                  <h2>Witaj w trasie.</h2>
                  <p>
                    Monitoruj pojazd, kontroluj zlecenie i synchronizuj dostawy
                    z JxF Logistics.
                  </p>
                  <div className="welcome-status">
                    <span className={`status-dot ${telemetryConnected ? "green" : "red"}`} />
                    {telemetryConnected
                      ? "Połączenie z ETS2 działa prawidłowo"
                      : "Oczekiwanie na połączenie z ETS2"}
                  </div>
                </div>
                <div className="welcome-art">
                  <div className="welcome-ring ring-one" />
                  <div className="welcome-ring ring-two" />
                  <BrandLogo className="welcome-logo-image" />
                  <span className="welcome-art-caption">LOGISTICS</span>
                </div>
              </section>

              <div className="section-title">
                <div>
                  <span className="eyebrow">CENTRUM INFORMACJI</span>
                  <h2>Status aplikacji</h2>
                  <p>Stan najważniejszych połączeń i usług</p>
                </div>
                <div className="live-indicator">
                  <span className={`status-dot ${telemetryConnected ? "green" : "red"}`} />
                  {telemetryConnected ? "SYSTEM ONLINE" : "SYSTEM OFFLINE"}
                </div>
              </div>

              <section className="status-grid">
                <article className="status-card">
                  <div className="status-card-top">
                    <div className="status-icon orange">▣</div>
                    <span className={`status-tag ${ets2Running ? "tag-green" : "tag-muted"}`}>
                      {ets2Running ? "AKTYWNA" : "NIEAKTYWNA"}
                    </span>
                  </div>
                  <span className="status-card-label">EURO TRUCK SIMULATOR 2</span>
                  <strong className="status-card-value">{ets2Status}</strong>
                  <p>{ets2Running ? "Wykryto proces gry" : "Oczekiwanie na uruchomienie gry"}</p>
                </article>

                <article className="status-card">
                  <div className="status-card-top">
                    <div className="status-icon blue">♙</div>
                    <span className="status-tag tag-green">ZALOGOWANO</span>
                  </div>
                  <span className="status-card-label">KONTO JXF LOGISTICS</span>
                  <strong className="status-card-value">Połączone</strong>
                  <p className="status-email">{userEmail}</p>
                </article>

                <article className="status-card">
                  <div className="status-card-top">
                    <div className="status-icon purple">⇄</div>
                    <span className={`status-tag ${telemetryConnected ? "tag-green" : "tag-muted"}`}>
                      {telemetryConnected ? "LIVE" : "OCZEKIWANIE"}
                    </span>
                  </div>
                  <span className="status-card-label">TELEMETRIA ETS2</span>
                  <strong className="status-card-value">{telemetryStatus}</strong>
                  <p>
                    {telemetryConnected
                      ? `Ostatni odczyt: ${lastUpdate}`
                      : telemetryError || "Oczekiwanie na dane z gry"}
                  </p>
                </article>
              </section>

              <div className="section-title section-title-spaced">
                <div>
                  <span className="eyebrow">MONITORING POJAZDU</span>
                  <h2>Dane pojazdu</h2>
                  <p>Parametry odczytywane bezpośrednio z Euro Truck Simulator 2</p>
                </div>
                <div className={`live-indicator ${telemetryConnected ? "live" : ""}`}>
                  <span className={`status-dot ${telemetryConnected ? "green" : "red"}`} />
                  {telemetryConnected ? "DANE NA ŻYWO" : "BRAK POŁĄCZENIA"}
                </div>
              </div>

              <section className="vehicle-panel">
                <div className="panel-heading">
                  <div className="vehicle-identity">
                    <div className="vehicle-avatar">🚛</div>
                    <div>
                      <span className="eyebrow">AKTUALNY POJAZD</span>
                      <h3>{truckName}</h3>
                      <p>
                        {telemetryConnected
                          ? "Odbieranie danych z gry"
                          : "Oczekiwanie na dane pojazdu"}
                      </p>
                    </div>
                  </div>
                  <div className={`engine-status ${telemetryData?.engine_enabled ? "engine-active" : ""}`}>
                    <span className="status-dot" />
                    {telemetryData?.engine_enabled ? "Silnik uruchomiony" : "Silnik wyłączony"}
                  </div>
                </div>

                <div className="vehicle-primary-grid">
                  <div className="speed-panel">
                    <span className="metric-label">AKTUALNA PRĘDKOŚĆ</span>
                    <div className="speed-value">
                      {formatNumber(speedKmh)}
                      <span>km/h</span>
                    </div>
                    <div className="speed-foot">
                      <span className="status-dot green" />
                      Odczyt z telemetrii
                    </div>
                    <div className="speed-decoration">KM/H</div>
                  </div>

                  <div className="vehicle-metric-card">
                    <div className="metric-card-icon">⌁</div>
                    <span className="metric-label">OBROTY SILNIKA</span>
                    <strong>{formatNumber(rpm)}</strong>
                    <small>obr./min</small>
                  </div>

                  <div className="vehicle-metric-card">
                    <div className="metric-card-icon">⚙</div>
                    <span className="metric-label">AKTUALNY BIEG</span>
                    <strong>{gear === undefined ? "—" : gear === 0 ? "N" : gear}</strong>
                    <small>{gear === 0 ? "Neutralny" : "Przekładnia"}</small>
                  </div>
                </div>

                <div className="subsection-heading">
                  <div>
                    <h4>Układ paliwowy</h4>
                    <p>Poziom płynów eksploatacyjnych</p>
                  </div>
                </div>

                <div className="fluid-grid">
                  <div className="fluid-panel">
                    <div className="fluid-top">
                      <div className="fluid-name">
                        <span className="fluid-icon fuel-icon">⛽</span>
                        <div>
                          <strong>Paliwo</strong>
                          <small>Olej napędowy</small>
                        </div>
                      </div>
                      <strong className="fluid-value">
                        {formatNumber(fuel, 1)} <small>l</small>
                      </strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill fuel-progress"
                        style={{ width: `${fuelPercent ?? 0}%` }}
                      />
                    </div>
                    <div className="fluid-bottom">
                      <span>
                        {fuelPercent === undefined
                          ? "Brak danych o pojemności"
                          : `${formatNumber(fuelPercent)}% zbiornika`}
                      </span>
                      <span>{fuelCapacity ? `${formatNumber(fuelCapacity)} l` : "—"}</span>
                    </div>
                  </div>

                  <div className="fluid-panel">
                    <div className="fluid-top">
                      <div className="fluid-name">
                        <span className="fluid-icon adblue-icon">◈</span>
                        <div>
                          <strong>AdBlue</strong>
                          <small>Płyn SCR</small>
                        </div>
                      </div>
                      <strong className="fluid-value">
                        {formatNumber(adblue, 1)} <small>l</small>
                      </strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill adblue-progress"
                        style={{ width: `${adbluePercent ?? 0}%` }}
                      />
                    </div>
                    <div className="fluid-bottom">
                      <span>
                        {adbluePercent === undefined
                          ? "Brak danych o pojemności"
                          : `${formatNumber(adbluePercent)}% zbiornika`}
                      </span>
                      <span>{adblueCapacity ? `${formatNumber(adblueCapacity)} l` : "—"}</span>
                    </div>
                  </div>
                </div>

                <div className="subsection-heading">
                  <div>
                    <h4>Pozostałe parametry</h4>
                    <p>Dodatkowe informacje o pojeździe</p>
                  </div>
                </div>

                <div className="vehicle-info-grid">
                  <div className="vehicle-info-item">
                    <span className="info-symbol">◎</span>
                    <div>
                      <small>ZASIĘG</small>
                      <strong>{formatNumber(range)} km</strong>
                    </div>
                  </div>
                  <div className="vehicle-info-item">
                    <span className="info-symbol">↗</span>
                    <div>
                      <small>PRZEBIEG</small>
                      <strong>{formatNumber(odometer)} km</strong>
                    </div>
                  </div>
                  <div className="vehicle-info-item">
                    <span className="info-symbol">ϟ</span>
                    <div>
                      <small>AKUMULATOR</small>
                      <strong>{formatNumber(battery, 1)} V</strong>
                    </div>
                  </div>
                  <div className="vehicle-info-item">
                    <span className="info-symbol">◌</span>
                    <div>
                      <small>ŚREDNIE ZUŻYCIE</small>
                      <strong>
                        {fuelAverage === undefined
                          ? "—"
                          : `${formatNumber(fuelAverage, 1)} l/100 km`}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="panel-footer">
                  <span>Źródło danych: SCS Telemetry Hub</span>
                  <span>Ostatnia aktualizacja: {lastUpdate || "Oczekiwanie"}</span>
                </div>
              </section>

              <div className="section-title section-title-spaced" id="current-order-heading">
                <div>
                  <span className="eyebrow">TRANSPORT</span>
                  <h2>Aktualne zlecenie</h2>
                  <p>Szczegóły bieżącego przewozu</p>
                </div>
                <div className={`live-indicator ${hasActiveJob ? "live" : ""}`}>
                  <span className={`status-dot ${hasActiveJob ? "green" : "red"}`} />
                  {hasActiveJob ? "ZLECENIE AKTYWNE" : "BRAK AKTYWNEGO ZLECENIA"}
                </div>
              </div>

              <section className="trip-panel" id="current-order">
                {hasActiveJob ? (
                  <>
                    <div className="trip-panel-top">
                      <div>
                        <span className="eyebrow">AKTYWNY TRANSPORT</span>
                        <h3>{cargoName}</h3>
                        <p>
                          {job?.job_market_known || "Zlecenie ETS2"}
                          {job?.cargo_loaded ? " · Ładunek załadowany" : ""}
                        </p>
                      </div>
                      <div className="trip-revenue">
                        <span>WYNAGRODZENIE</span>
                        <strong>
                          {formatNumber(job?.income)} <small>zł</small>
                        </strong>
                      </div>
                    </div>

                    <div className="route-grid">
                      <div className="route-location">
                        <span className="route-point-dot start-dot" />
                        <span className="route-type">MIEJSCE ZAŁADUNKU</span>
                        <strong>{sourceCity}</strong>
                        <small>{job?.source_company || "—"}</small>
                      </div>
                      <div className="route-connector">
                        <div className="route-dash" />
                        <span>🚛</span>
                        <div className="route-dash" />
                      </div>
                      <div className="route-location route-destination">
                        <span className="route-point-dot end-dot" />
                        <span className="route-type">MIEJSCE ROZŁADUNKU</span>
                        <strong>{destinationCity}</strong>
                        <small>{job?.destination_company || "—"}</small>
                      </div>
                    </div>

                    <div className="trip-metrics">
                      <div>
                        <span>MASA ŁADUNKU</span>
                        <strong>
                          {formatNumber(
                            job?.cargo_mass_kg === undefined
                              ? undefined
                              : job.cargo_mass_kg / 1000,
                            1
                          )} t
                        </strong>
                      </div>
                      <div>
                        <span>PLANOWANY DYSTANS</span>
                        <strong>{formatNumber(job?.planned_distance_km)} km</strong>
                      </div>
                      <div>
                        <span>DO CELU</span>
                        <strong>
                          {formatNumber(
                            typeof telemetryData?.navigation_distance_m === "number"
                              ? telemetryData.navigation_distance_m / 1000
                              : undefined,
                            1
                          )} km
                        </strong>
                      </div>
                      <div>
                        <span>PRĘDKOŚĆ</span>
                        <strong>{formatNumber(speedKmh)} km/h</strong>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="empty-trip">
                    <div className="empty-trip-icon">⇄</div>
                    <span className="eyebrow">STATUS TRANSPORTU</span>
                    <h3>
                      {telemetryConnected
                        ? "Nie masz aktywnego zlecenia"
                        : "Oczekiwanie na telemetrię"}
                    </h3>
                    <p>
                      {telemetryConnected
                        ? "Po przyjęciu zlecenia w ETS2 jego szczegóły pojawią się tutaj automatycznie."
                        : "Uruchom ETS2 i sprawdź, czy wtyczka telemetryczna jest aktywna."}
                    </p>
                    <div className="empty-trip-status">
                      <div>
                        <span>GRA</span>
                        <strong>{ets2Running ? "Uruchomiona" : "Wyłączona"}</strong>
                      </div>
                      <div>
                        <span>TELEMETRIA</span>
                        <strong>{telemetryConnected ? "Aktywna" : "Brak danych"}</strong>
                      </div>
                      <div>
                        <span>OSTATNI ODCZYT</span>
                        <strong>{lastUpdate || "—"}</strong>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {lastGameEvent && (
                <>
                  <div className="section-title section-title-spaced">
                    <div>
                      <span className="eyebrow">DZIENNIK ZDARZEŃ</span>
                      <h2>Ostatnie zdarzenie z gry</h2>
                      <p>Informacja odebrana ze strumienia ETS2</p>
                    </div>
                    <div className="live-indicator live">
                      <span className="status-dot green" />
                      ODEBRANO
                    </div>
                  </div>

                  <section className="event-panel">
                    <div className="event-heading">
                      <div className="event-icon">✓</div>
                      <div>
                        <span className="eyebrow">
                          ZDARZENIE · {lastGameEvent.receivedAt}
                        </span>
                        <h3>{getEventName(lastGameEvent.name)}</h3>
                      </div>
                    </div>

                    {lastGameEvent.name === "job_delivered" && (
                      <>
                        <div className="event-metrics">
                          <div>
                            <span>PRZYCHÓD</span>
                            <strong>{formatNumber(lastGameEvent.revenue)} zł</strong>
                          </div>
                          <div>
                            <span>ZDOBYTE XP</span>
                            <strong>{formatNumber(lastGameEvent.earned_xp)}</strong>
                          </div>
                          <div>
                            <span>DYSTANS</span>
                            <strong>{formatNumber(lastGameEvent.distance_km, 1)} km</strong>
                          </div>
                          <div>
                            <span>USZKODZENIE ŁADUNKU</span>
                            <strong>{formatNumber(lastGameEvent.cargo_damage, 1)}%</strong>
                          </div>
                        </div>
                        <div className={`sync-result sync-${deliverySyncStatus}`}>
                          <div>
                            <strong>Synchronizacja z JxF Logistics</strong>
                            <span>{deliverySyncMessage || "Oczekiwanie na zapis"}</span>
                          </div>
                          <b>{deliverySyncLabel}</b>
                        </div>
                      </>
                    )}

                    {lastGameEvent.name === "job_cancelled" && (
                      <div className="event-single-value">
                        <span>Kara za anulowanie</span>
                        <strong>{formatNumber(lastGameEvent.cancel_penalty)} zł</strong>
                      </div>
                    )}

                    {lastGameEvent.name === "player_fined" && (
                      <div className="event-single-value">
                        <span>Kwota mandatu</span>
                        <strong>{formatNumber(lastGameEvent.amount)} zł</strong>
                      </div>
                    )}

                    {["tollgate_paid", "ferry_used", "train_used", "refuel_paid"].includes(
                      lastGameEvent.name || ""
                    ) && (
                      <div className="event-single-value">
                        <span>Kwota</span>
                        <strong>{formatNumber(lastGameEvent.amount)} zł</strong>
                      </div>
                    )}
                  </section>
                </>
              )}

              <div className="section-title section-title-spaced">
                <div>
                  <span className="eyebrow">KONTROLA POŁĄCZEŃ</span>
                  <h2>Diagnostyka aplikacji</h2>
                  <p>Informacje o komunikacji z grą i usługami JxF</p>
                </div>
              </div>

              <section className="diagnostics-grid">
                <article className="diagnostic-card">
                  <div className="diagnostic-heading">
                    <div className="diagnostic-icon">▣</div>
                    <div>
                      <h3>Połączenie z grą</h3>
                      <span>Euro Truck Simulator 2</span>
                    </div>
                    <span className={`status-dot ${ets2Running ? "green" : "red"}`} />
                  </div>
                  <p>
                    {ets2Running
                      ? "Aplikacja wykryła uruchomione Euro Truck Simulator 2."
                      : "Aplikacja oczekuje na uruchomienie Euro Truck Simulator 2."}
                  </p>
                  <div className="diagnostic-row">
                    <span>Wykrywanie gry</span>
                    <strong>{ets2Status}</strong>
                  </div>
                  <div className="diagnostic-row">
                    <span>Serwer telemetryczny</span>
                    <strong>{telemetryStatus}</strong>
                  </div>
                </article>

                <article className="diagnostic-card">
                  <div className="diagnostic-heading">
                    <div className="diagnostic-icon purple">⇄</div>
                    <div>
                      <h3>Synchronizacja</h3>
                      <span>Odbieranie danych z gry</span>
                    </div>
                    <span
                      className={`status-dot ${
                        deliverySyncStatus === "error"
                          ? "red"
                          : deliverySyncStatus === "saved"
                            ? "green"
                            : telemetryColor
                      }`}
                    />
                  </div>
                  <p>
                    {telemetryConnected
                      ? "Aplikacja odbiera dane z wtyczki telemetrycznej."
                      : "Aplikacja oczekuje na dane z gry."}
                  </p>
                  <div className="diagnostic-row">
                    <span>Ostatni odczyt</span>
                    <strong>{lastUpdate || "—"}</strong>
                  </div>
                  <div className="diagnostic-row">
                    <span>Stan telemetrii</span>
                    <strong>{telemetryStatus}</strong>
                  </div>
                  <div className="diagnostic-row">
                    <span>Ostatnia dostawa</span>
                    <strong>{deliverySyncLabel}</strong>
                  </div>
                </article>
              </section>
            </>
          )}

          <footer className="page-footer">
            <span>© 2026 JxF Logistics</span>
            <span>
              JxF Logistics Client <b>v{appVersion}</b>
            </span>
          </footer>
        </div>
      </section>
    </main>
  );
}

export default App;
