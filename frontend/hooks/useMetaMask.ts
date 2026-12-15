"use client";
import { useState, useEffect, useCallback } from "react";
import { ethers } from "ethers";
import { notify } from "@/lib/notify";

declare global {
  interface Window {
    ethereum?: ethers.Eip1193Provider & {
      on: (event: string, cb: (...args: unknown[]) => void) => void;
      removeListener: (event: string, cb: (...args: unknown[]) => void) => void;
    };
  }
}

export function useMetaMask() {
  const [provider, setProvider] = useState<ethers.BrowserProvider | null>(null);
  const [signer, setSigner] = useState<ethers.JsonRpcSigner | null>(null);
  const [address, setAddress] = useState<string>("");

  /** Use the accounts MetaMask already shares with this site, preferring the one registered to this login. Never prompts. */
  const sync = useCallback(async () => {
    if (!window.ethereum) return;
    const p = new ethers.BrowserProvider(window.ethereum);
    const accounts: string[] = await p.send("eth_accounts", []);
    const registered = localStorage.getItem("wallet")?.toLowerCase();
    const account = accounts.find((a) => a.toLowerCase() === registered) ?? accounts[0];
    const s = account ? await p.getSigner(account) : null;
    setProvider(s ? p : null);
    setSigner(s);
    setAddress(s ? s.address : "");
  }, []);

  const request = useCallback(
    async (method: string, params: unknown[]) => {
      if (!window.ethereum) {
        notify.error("MetaMask not installed", "Please install it to use this app.");
        return;
      }
      try {
        await window.ethereum.request({ method, params });
        await sync();
      } catch (err) {
        const { code, message } = err as { code?: number; message?: string };
        if (code !== 4001) notify.error("Couldn't connect wallet", message); // 4001: closed by the user
      }
    },
    [sync]
  );

  const connect = useCallback(() => request("eth_requestAccounts", []), [request]);
  /** Always opens MetaMask's account picker, even when an account is already connected. */
  const reconnect = useCallback(() => request("wallet_requestPermissions", [{ eth_accounts: {} }]), [request]);

  // Each component using this hook keeps its own signer, so all of them restore
  // it on mount and follow account changes; no page refresh is needed.
  useEffect(() => {
    const eth = window.ethereum;
    if (!eth) return;
    const onChange = () => void sync().catch(() => {});
    onChange();
    eth.on("accountsChanged", onChange);
    return () => eth.removeListener("accountsChanged", onChange);
  }, [sync]);

  return { provider, signer, address, connect, reconnect };
}
