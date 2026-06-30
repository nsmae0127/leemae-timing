import { useCallback, useEffect, useState } from "react";
import type { Title } from "./titleCatalog";

export function useTitleCatalog() {
  const [titles, setTitles] = useState<Title[]>([]);

  useEffect(() => {
    let disposed = false;

    fetch("/data/titles.json")
      .then(res => res.json())
      .then(data => {
        if (!disposed) setTitles(data);
      })
      .catch(err => console.error("Failed to load titles:", err));

    return () => {
      disposed = true;
    };
  }, []);

  const getTitleColor = useCallback((titleName?: string) => {
    if (!titleName) return "#858594";
    const match = titles.find(title => title.titleName === titleName);
    return match ? match.badgeColor : "#858594";
  }, [titles]);

  return { titles, getTitleColor };
}
