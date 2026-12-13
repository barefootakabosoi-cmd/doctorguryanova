"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { getCookieConsent, onConsent } from "@/lib/cookie-consent";
import { captureAttributionFromCurrentPage } from "@/lib/attribution";

/**
 * Отправляет цель в Яндекс.Метрику, если есть consent и ym инициализирован.
 * Безопасно: проверяет окружение, наличие ym, consent и ID счётчика.
 */
export function sendMetrikaGoal(goalName: string): void {
  if (typeof window === "undefined") return;
  if (!getCookieConsent()) return;
  const ymId = process.env.NEXT_PUBLIC_YANDEX_METRIKA_ID;
  if (!ymId) return;
  const w = window as typeof window & { ym?: (...args: unknown[]) => void };
  if (typeof w.ym !== "function") return;
  w.ym(Number(ymId), "reachGoal", goalName);
}

export default function YandexMetrika() {
  const ymId = process.env.NEXT_PUBLIC_YANDEX_METRIKA_ID;
  const pathname = usePathname();
  const [consented, setConsented] = useState(false);

  useEffect(() => {
    if (getCookieConsent()) {
      setConsented(true);
      return;
    }
    const unsub = onConsent(() => setConsented(true));
    return unsub;
  }, []);

  useEffect(() => {
    if (consented) captureAttributionFromCurrentPage();
  }, [consented, pathname]);

  useEffect(() => {
    if (!ymId || !consented) return;
    const onClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest('a[href^="tel:"]')) {
        const w = window as typeof window & { ym?: (...args: unknown[]) => void };
        w.ym?.(Number(ymId), "reachGoal", "phone_click");
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [ymId, consented]);

  if (!ymId || !consented) return null;

  return (
    <>
      <Script id="yandex-metrika" strategy="afterInteractive">
        {`
          (function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};
          m[i].l=1*new Date();
          for(var j=0;j<document.scripts.length;j++){if(document.scripts[j].src===r){return;}}
          k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})
          (window, document, "script", "https://mc.yandex.ru/metrika/tag.js", "ym");

          ym(${ymId}, "init", {
            clickmap: true,
            trackLinks: true,
            accurateTrackBounce: true,
            webvisor: true
          });
        `}
      </Script>
      <noscript>
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`https://mc.yandex.ru/watch/${ymId}`}
            style={{ position: "absolute", left: "-9999px" }}
            alt=""
          />
        </div>
      </noscript>
    </>
  );
}
