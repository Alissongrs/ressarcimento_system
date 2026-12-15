import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

// Dois temas no sistema: 'sap' (padrão claro) e 'preto' (escuro). O botão na barra superior
// alterna entre eles e a escolha persiste em localStorage.
const TEMAS = ['sap', 'preto'];
const PADRAO = 'sap';

const ThemeContext = createContext({ theme: PADRAO, setTheme: () => {}, toggleTheme: () => {} });

function temaSalvo() {
  try {
    const t = localStorage.getItem('theme');
    return TEMAS.includes(t) ? t : PADRAO;
  } catch {
    return PADRAO;
  }
}

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(temaSalvo);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  const setTheme = useCallback((t) => setThemeState(TEMAS.includes(t) ? t : PADRAO), []);
  const toggleTheme = useCallback(() => setThemeState((p) => (p === 'preto' ? 'sap' : 'preto')), []);

  const value = useMemo(() => ({ theme, setTheme, toggleTheme }), [theme, setTheme, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
