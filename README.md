# homebridge-morento-purifier

[![certified-by-homebridge](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-morento-purifier.json&style=for-the-badge&logo=homebridge&logoColor=white)](https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge)

A Homebridge plugin for the **Morento HY4866-WF** Wi-Fi air purifier (a Tuya device). It works over your local network, so it needs no cloud and no Tuya IoT subscription.

Developed by **aRamadi**.

## What you get in Apple Home

All of these controls are in the one Air Purifier tile. Sleep Mode and Child Lock are small toggles inside it (they become separate tiles only if you turn on "Show as Separate Tiles"):

| Control | Purifier |
|---|---|
| On / Off | Power |
| Auto / Manual | Auto mode / last manual speed |
| **Sleep Mode** toggle | Sleep |
| Fan slider 25 / 50 / 75 / 100% | Speed 1 / 2 / 3 / 4 |
| **Child Lock** toggle | Panel lock (also exposed as HomeKit "Lock Physical Controls" for apps like Eve) |
| Air quality + PM2.5 | Built-in sensor |
| Filter life + "replace filter" alert | Filter life; resetting it in Home resets it on the purifier |

## Setup

Install the plugin and configure it from the Homebridge UI. For each purifier you need:

- **Device ID**: Smart Life app → the purifier → ✎ → Device Information → "Virtual ID".
- **Local Key**: a 16-character key (see below).
- **IP address**: the purifier's address on your LAN, from your router's client list. Reserve it in the router so it doesn't change.

```json
{
  "platform": "MorentoPurifier",
  "devices": [
    { "name": "Bedroom Air Purifier", "id": "YOUR_DEVICE_ID", "key": "YOUR_LOCAL_KEY", "ip": "192.168.1.50", "version": "3.4" }
  ]
}
```

Advanced options: `sleepSwitch` and `childLockSwitch` (both default `true`), `version` (Tuya protocol, default `3.4`) and `filterAlertPercent` (default `10`). Turning `childLockSwitch` off also hides the built-in "Lock Physical Controls".

## Getting the Local Key

**Option A: Smart Life QR login (free, no developer account)**

This repo includes [`tools/get_local_key.py`](tools/get_local_key.py), which uses the same QR login as Home Assistant's Tuya integration.

1. Get your user code: in the Smart Life app go to **Me → ⚙ (top right) → Account and Security → User Code** and copy it.
2. On the Homebridge machine (or any computer with Python 3.9+), install the script's two dependencies:
   ```sh
   python3 -m venv ~/tuya-key
   ~/tuya-key/bin/pip install tuya-device-sharing-sdk qrcode
   curl -fsSLo ~/tuya-key/get_local_key.py https://raw.githubusercontent.com/aRamadi/homebridge-morento-purifier/main/tools/get_local_key.py
   ```
3. Run it with your user code:
   ```sh
   ~/tuya-key/bin/python ~/tuya-key/get_local_key.py YOUR_USER_CODE
   ```
   A QR code appears in the terminal. Make the window big enough to show all of it.
4. In Smart Life, on the **Home** tab tap **+** (or the scan icon) in the top right, scan the code and tap **Confirm login**. You have 5 minutes. Scan from a different screen than the phone you're using.
5. The script lists every device in your account with its `id` and `local key`. Copy the purifier's values into the plugin settings and restart Homebridge.

To have the script write the key into Homebridge for you, run it with `sudo` and `--update-config`. It updates every MorentoPurifier device whose `id` matches, backs up `config.json` first, and then you restart Homebridge:
```sh
sudo ~/tuya-key/bin/python ~/tuya-key/get_local_key.py YOUR_USER_CODE --update-config
sudo systemctl restart homebridge
```
Other options: `--mask` hides most of each key in the output, `--config PATH` points at a different `config.json`, and `--png FILE` also saves the QR code as an image (needs `pip install pypng`).

The login only lasts for that run; nothing is saved. When you're done you can delete it with `rm -rf ~/tuya-key`.

**Option B: Tuya IoT Platform**: link your Smart Life account to a cloud project and run `python -m tinytuya wizard`. Note that the free IoT Core trial expires.

Keep your local key private. It changes if you remove the purifier from the app and re-pair it. When that happens the log shows `Could not connect (read ECONNRESET)` every minute; run the script again to get the new key.

## Tuya data points (HY4866-WF)

| DP | Meaning |
|---|---|
| 1 | Power (bool) |
| 2 | PM2.5 (µg/m³) |
| 3 | Mode: `auto`, `sleep`, `1F`–`4F` |
| 5 | Filter life (%) |
| 7 | Child lock (bool) |
| 11 | Filter reset (bool) |

Only one local connection is allowed at a time, so don't control the purifier from another local Tuya integration at the same time.

## License

MIT © aRamadi
