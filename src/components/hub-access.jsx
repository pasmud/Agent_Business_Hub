import React, { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/glass/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/glass/card";
import { Input } from "@/components/glass/input";
import { Spinner } from "@/components/glass/spinner";
import { api } from "@/lib/office";

export function HubAccess({ children }) {
  const [allowed, setAllowed] = useState(null);
  const [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(false);
  const requireSignIn = useCallback(() => {
    setNotice("Enter the admin code to continue.");
    setAllowed(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api("/api/admin", { signal: controller.signal }).then(() => {
      if (!controller.signal.aborted) setAllowed(true);
    }, (error) => {
      if (controller.signal.aborted) return;
      if (error.status !== 401) setNotice("The Hub is unreachable. Try again shortly.");
      setAllowed(false);
    });
    return () => controller.abort();
  }, []);

  async function signIn(event) {
    event.preventDefault();
    if (checking) return;
    const code = String(new FormData(event.currentTarget).get("adminCode") ?? "").trim();
    setChecking(true);
    setNotice("");
    try {
      await api("/api/admin", { method: "POST", token: code });
      setAllowed(true);
    } catch (error) {
      setNotice(error.status === 401 ? "That admin code didn’t match." : error.message);
    } finally {
      setChecking(false);
    }
  }

  if (allowed) return children(requireSignIn);
  return <main className="hub-access">
    <Card className="hub-access-card" material="solid" size="sm">
      <CardHeader><CardTitle>Agent Business Hub</CardTitle></CardHeader>
      <CardContent>
        {allowed === null ? <div className="hub-access-check" role="status">
          <Spinner aria-hidden /> Checking sign-in…
        </div> : <form className="unlock-form" onSubmit={signIn}>
          <label htmlFor="hub-admin-code">Hub admin code</label>
          <Input id="hub-admin-code" name="adminCode" type="password" autoComplete="current-password"
            autoCapitalize="none" spellCheck={false} autoFocus required />
          {notice && <p className="inline-error" role="alert">{notice}</p>}
          <Button type="submit" loading={checking}>Unlock Hub</Button>
        </form>}
      </CardContent>
    </Card>
  </main>;
}
