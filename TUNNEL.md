# Fixed link: musemulti.securefine.com

Landing page first, Muse Multi password asked every visit, short 2h
session in sessionStorage only. Do NOT expose the tunnel before this
password gate build (v1.0.51+) is installed and logged in on the PC.

## Cloudflare Tunnel steps (laptop/domain side)
1. PC: open Muse Multi, log in. Settings → Browser + phone link shows
   Listening, localhost http://localhost:4780/mirror. LAN can stay OFF
   (tunnel reaches loopback; no firewall/port-forward change).
2. Cloudflare dashboard → Zero Trust → Networks → Tunnels → Create
   tunnel (Cloudflared), name e.g. `muse-multi`. Copy the install
   command/token shown (keep it private, never commit it).
3. On the PC (PowerShell as admin): run the Cloudflare install command
   for Windows (`cloudflared.exe service install <token>`), or install
   cloudflared and run it as a service so it survives reboot.
4. Tunnel → Public Hostname → Add: Subdomain `musemulti`, Domain
   `securefine.com`, Type `HTTP`, URL `127.0.0.1:4780`. Save.
   (Cloudflare creates the DNS CNAME automatically.)
5. Optional but recommended: Zero Trust → Access → Applications →
   add musemulti.securefine.com with your email one-time PIN as a
   second gate in front of the Muse Multi password.
6. Test from phone (mobile data, Wi-Fi off): open
   https://musemulti.securefine.com → landing → Muse Multi password →
   Accounts grid. Close tab, reopen → password asked again.
7. If PC/app is off or logged out, the link shows unreachable — the
   engine must be running on the computer. Auto approve keeps running
   in the EXE after phone/browser closes.

Never port-forward 4780. Never share the tunnel token. Revoke paired
devices / change Muse Multi password if the link is ever shared.
