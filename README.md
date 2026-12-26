# Van Sales and Stock app

Admin dashboard and driver app in one program. Open the same web address on a computer or phone; the screen changes by who logs in.

## 1. Try it on your computer
1. Install **Node.js 22 LTS or newer** from nodejs.org.
2. Unzip the folder. On Windows double-click `start-windows.bat`. On Mac/Linux run `node server.js`.
3. The black window shows the **admin password** (first start only). Write it down.
4. Open http://localhost:3000 and log in with ID `admin`.

## 2. Put it online for your drivers
Phones allow location and microphone only on an **https://** address. Ask your developer or hosting person to:
- run it on a server or cloud host that has a **permanent disk** (do not use a free host that erases files),
- set the `DATA_DIR` folder on that disk (a `Dockerfile` is included),
- put HTTPS in front of it (for example Caddy or Nginx, passing `X-Forwarded-Proto`),
- copy the whole data folder to another place every day (backup). Stop the app while copying, or copy all `vansales.db*` files together.

On the driver's phone: open the address in Chrome, menu, **Add to Home screen** (iPhone: Safari, Share, Add to Home Screen).

## 3. First setup (admin)
1. Change your password (tap "Admin" on top) and set your business name (bottom of Dashboard).
2. **Products & stock**: rename the flavours, add photos, set the price of one case or packet.
3. **Add / less stock** > "New stock came to warehouse": enter your opening count.
4. **Drivers**: create a login ID and password for each driver.
5. Driver logs in and uploads Aadhaar and licence. You check and **Approve**.
6. **Vehicles**: assign the driver. Add more vehicles with "+ Vehicle".
7. **Shops**: add existing shops and their old balance (drivers can also add shops during a visit).

## 4. Daily work
| Step | Who | Result |
|---|---|---|
| Load vehicle | Admin | Warehouse stock reduces |
| Confirm count | Driver | Stock moves to the vehicle |
| Shop visit: photo, location, sale, money, remark/audio | Driver | Vehicle stock reduces |
| Return unsold or damaged stock | Driver or admin | Admin accepts driver returns |
| Receive cash | Admin | Compared with what the driver should give |
| Settle mismatches | Admin | Note what the driver said |

## 5. Money rules
- Bill = quantity x price you set. The driver cannot change the price.
- Cash + UPI + Credit must equal the bill. If not, the sale is saved and shown to you as **Short** or **Extra**.
- Credit goes to the shop's balance. Money for old balance is entered separately.
- UPI is what the driver typed. **Check it against your bank or UPI statement.**
- A wrong sale cannot be edited. Admin cancels it (with a reason) and the driver enters it again.

## 6. Limits of this first version
- The driver needs internet to save. If it fails, keep the form open and press Save again (no double sale). Closing the app loses that unsaved entry.
- English only.
- One admin login.
- No GST invoice or bill printing.
- Location comes from the phone and a fake-GPS app can fool it. Compare with the shop photo.

## 7. Aadhaar safety
Ask drivers to hide the first 8 digits (or use "masked Aadhaar"). Only admin and that driver can open the photo. The files are not encrypted on the server, so protect the server, and ask a local advisor about data protection rules.

Forgot admin password: start once with the setting `RESET_ADMIN_PASSWORD=newpassword`, then remove it.
