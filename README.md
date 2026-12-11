# homebridge-morento-purifier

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

Advanced options: `sleepSwitch` and `childLockSwitch` (both default `true`), `version` (Tuya protocol, default `3.4`) and `filterAlertPercent` (default `10`).

## Getting the Local Key

**Option A: Smart Life QR login (free, no developer account)**
1. In Smart Life go to Me → ⚙ → Account and Security → User Code, and copy the code.
2. On any computer run `pip install tuya-device-sharing-sdk`, then use its QR login (the same flow the Home Assistant Tuya integration uses) with your user code.
3. Scan the QR code with the Smart Life app. The device list it returns has each device's `local_key`.

**Option B: Tuya IoT Platform**: link your Smart Life account to a cloud project and run `python -m tinytuya wizard`. Note that the free IoT Core trial expires.

Keep your local key private. It changes if you remove the purifier from the app and re-pair it.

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
