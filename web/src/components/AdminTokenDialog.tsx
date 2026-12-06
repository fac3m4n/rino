import { KeyRoundIcon } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { onAdminTokenNeeded } from "../api";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";

/** Asks for the deployment's admin token when an action that spends testnet funds gets a 401. */
export function AdminTokenDialog() {
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(false);
  const [value, setValue] = useState("");
  const resolver = useRef<((token: string | null) => void) | null>(null);

  useEffect(() => {
    onAdminTokenNeeded(
      (isRetry) =>
        new Promise((resolve) => {
          resolver.current = resolve;
          setRetry(isRetry);
          setValue("");
          setOpen(true);
        }),
    );
  }, []);

  function finish(token: string | null) {
    resolver.current?.(token);
    resolver.current = null;
    setOpen(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (value.trim()) finish(value.trim());
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && finish(null)}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRoundIcon className="size-4 text-brand" aria-hidden="true" />
              Admin token needed
            </DialogTitle>
            <DialogDescription>Running the committee spends testnet HBAR and LLM credits, so this public deployment asks for a token. Reading the dashboard never does.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={retry || undefined}>
              <FieldLabel htmlFor="admin-token">Token</FieldLabel>
              <Input id="admin-token" type="password" autoComplete="off" autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={retry || undefined} />
              {retry ? <FieldError>That token wasn't accepted. Try again.</FieldError> : <FieldDescription>Stored in this browser only.</FieldDescription>}
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" />}>Cancel</DialogClose>
            <Button type="submit" disabled={!value.trim()}>
              Continue
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
