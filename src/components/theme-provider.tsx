import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "../lib/useAuth";
import { isSvipGroup } from "../lib/membership";
import { readSkin, type SvipSkin } from "../lib/svipSkins";

export type Theme = "light" | "dark" | "system";

interface ThemeProviderProps {
  children: ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
}

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: "light" | "dark";
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  isSvip: boolean;
  skin: SvipSkin | null;
  setSkin: (skin: SvipSkin) => void;
}

const ThemeProviderContext = createContext<ThemeContextValue | undefined>(
  undefined,
);
const systemMode = "(prefers-color-scheme: dark)";

export function ThemeProvider({
  children,
  defaultTheme = "light",
  storageKey = "ai-helper-theme",
}: ThemeProviderProps) {
  const { authState, wallet, authSessionGeneration } = useAuth();
  const user = authState.is_logged_in ? authState.user : null;
  const skinKey =
    user && isSvipGroup(wallet?.group) ? `${storageKey}-svip-${user.id}` : null;
  const [theme, setThemeState] = useState<Theme>(() => {
    try {
      const stored =
        window.localStorage.getItem(storageKey) ||
        (storageKey === "ai-helper-theme" &&
          window.localStorage.getItem("bobapi-theme"));
      if (stored === "light" || stored === "dark" || stored === "system")
        return stored;
    } catch {
      /* Use the default if storage is disabled. */
    }
    return defaultTheme;
  });
  const [systemDark, setSystemDark] = useState(
    () =>
      typeof window !== "undefined" && window.matchMedia(systemMode).matches,
  );

  // 会员皮肤只覆盖外观。手动切回普通主题在本次会话内有效，不会被刷新钱包打断。
  const [choice, setChoice] = useState<{
    session: number;
    skin: SvipSkin | null;
  } | null>(null);
  const skin = useMemo(() => {
    if (!skinKey) return null;
    if (choice?.session === authSessionGeneration) return choice.skin;
    return readSkin(skinKey);
  }, [skinKey, choice, authSessionGeneration]);
  const resolvedTheme =
    skin || theme === "dark" || (theme === "system" && systemDark)
      ? "dark"
      : "light";

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, theme);
    } catch {
      /* The current window can still change themes. */
    }
  }, [theme, storageKey]);

  useLayoutEffect(() => {
    const root = window.document.documentElement;
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.classList.toggle("light", resolvedTheme === "light");
    if (skin) root.dataset.svipSkin = skin.id;
    else delete root.dataset.svipSkin;
  }, [resolvedTheme, skin]);

  useEffect(() => {
    const query = window.matchMedia(systemMode);
    const update = () => setSystemDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const setTheme = (next: Theme) => {
      if (skinKey) setChoice({ session: authSessionGeneration, skin: null });
      setThemeState(next);
    };
    return {
      theme,
      resolvedTheme,
      setTheme,
      toggleTheme: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
      isSvip: !!skinKey,
      skin,
      setSkin: (next) => {
        if (!skinKey) return;
        setChoice({ session: authSessionGeneration, skin: next });
        try {
          window.localStorage.setItem(skinKey, next.id);
        } catch {
          /* Keep the choice for this session. */
        }
      },
    };
  }, [theme, resolvedTheme, skinKey, skin, authSessionGeneration]);

  return (
    <ThemeProviderContext.Provider value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeProviderContext);
  if (!context) throw new Error("useTheme requires ThemeProvider");
  return context;
}
