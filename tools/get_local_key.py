#!/usr/bin/env python3
"""Get your Tuya local keys by scanning a QR code with the Smart Life app.

This uses the same login flow as Home Assistant's Tuya integration, so no
Tuya developer account is needed.

Setup (any computer with Python 3.9+, including the Homebridge Pi):
    python3 -m venv ~/tuya-key
    ~/tuya-key/bin/pip install tuya-device-sharing-sdk qrcode

Usage:
    ~/tuya-key/bin/python get_local_key.py <user code>
        Shows a QR code in the terminal, waits for you to scan it, then lists
        every device in your account with its id and local key.

    sudo ~/tuya-key/bin/python get_local_key.py <user code> --update-config
        Also writes the new key into the MorentoPurifier entries of Homebridge's
        config.json (default /var/lib/homebridge/config.json, change it with
        --config). The file is backed up first. Restart Homebridge afterwards.

Your user code is in Smart Life: Me -> gear icon -> Account and Security ->
User Code. The login lasts only for this run; nothing is saved to disk.
"""
import argparse
import json
import shutil
import sys
import time

import qrcode
from tuya_sharing import LoginControl, Manager

CLIENT_ID = "HA_3y9q4ak7g4ephrvke"
SCHEMA = "haauthorize"
WAIT_SECONDS = 300


def mask(key):
    if not key:
        return "(none)"
    return key[:2] + "*" * max(0, len(key) - 4) + key[-2:]


def update_config(path, devices):
    keys = {d.id: d.local_key for d in devices if getattr(d, "local_key", None)}
    with open(path) as f:
        cfg = json.load(f)
    changed = []
    for platform in cfg.get("platforms", []):
        if platform.get("platform") != "MorentoPurifier":
            continue
        for dev in platform.get("devices", []):
            new_key = keys.get(dev.get("id"))
            if new_key is None:
                print(f"Not in your Smart Life account: {dev.get('name') or dev.get('id')}")
            elif dev.get("key") == new_key:
                print(f"Key already up to date: {dev.get('name') or dev.get('id')}")
            else:
                dev["key"] = new_key
                changed.append(dev.get("name") or dev.get("id"))
    if not changed:
        print("config.json not changed.")
        return
    backup = path + ".bak-" + time.strftime("%Y%m%d-%H%M%S")
    shutil.copy2(path, backup)
    with open(path, "w") as f:
        json.dump(cfg, f, indent=4)
    print(f"Updated the key for: {', '.join(changed)}")
    print(f"Backup saved as {backup}. Restart Homebridge to use the new key.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("user_code", help="Smart Life user code (Me -> gear -> Account and Security -> User Code)")
    parser.add_argument("--update-config", action="store_true", help="write the new key into Homebridge's config.json")
    parser.add_argument("--config", default="/var/lib/homebridge/config.json", help="path to Homebridge's config.json")
    parser.add_argument("--mask", action="store_true", help="show only the first and last two characters of each key")
    parser.add_argument("--png", metavar="FILE", help="also save the QR code as a PNG (needs: pip install pypng)")
    args = parser.parse_args()

    login = LoginControl()
    resp = login.qr_code(CLIENT_ID, SCHEMA, args.user_code)
    if not resp.get("success"):
        sys.exit(f"Could not start the QR login: {resp.get('msg') or resp}. Check the user code.")
    token = resp["result"]["qrcode"]

    qr = qrcode.QRCode(border=2)
    qr.add_data(f"tuyaSmart--qrLogin?token={token}")
    qr.print_ascii(invert=True)
    if args.png:
        qr.make_image().save(args.png)
        print(f"QR code also saved to {args.png}")
    print("In Smart Life, tap + (or the scan icon) on the Home tab, scan this code, and confirm the login.")
    print(f"Waiting up to {WAIT_SECONDS // 60} minutes...")

    deadline = time.time() + WAIT_SECONDS
    while True:
        ok, info = login.login_result(token, CLIENT_ID, args.user_code)
        if ok:
            break
        if time.time() > deadline:
            sys.exit("Timed out. Run the script again for a new QR code.")
        time.sleep(3)
    print("Login approved.\n")

    manager = Manager(CLIENT_ID, args.user_code, info["terminal_id"], info["endpoint"], info)
    manager.update_device_cache()
    devices = list(manager.device_map.values())
    if not devices:
        sys.exit("No devices found in this Smart Life account.")
    for d in devices:
        key = getattr(d, "local_key", "") or ""
        print(f"{d.name}")
        print(f"  id:        {d.id}")
        print(f"  local key: {mask(key) if args.mask else key or '(none)'}")
        print(f"  product:   {getattr(d, 'product_name', '')}\n")

    if args.update_config:
        update_config(args.config, devices)


if __name__ == "__main__":
    main()
