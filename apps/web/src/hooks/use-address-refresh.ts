import { ADDRESS_REFRESH_MS } from "@app/data/modules/boards/queries";
import { useEffect } from "react";
import { useRouter } from "@/i18n/navigation";

/** A signed-out page's screens stand at addresses that end: the server is asked again before they do. */
export function useAddressRefresh(): void {
  const router = useRouter();
  useEffect(() => {
    const again = setInterval(() => router.refresh(), ADDRESS_REFRESH_MS);
    return () => clearInterval(again);
  }, [router]);
}
