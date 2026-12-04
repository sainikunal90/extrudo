# Extrudo

Extrudo is a website for a 3D printing service in Gurgaon. Customers upload an STL file or pick a ready model, see the price change as they choose material, quality, infill and size, add several models to one cart, and pay by UPI at checkout.

The whole site is one file, `index.html`. It needs no build step and no server.

## What it does

- **Estimates:** a 3D preview on a build plate, with filament weight in grams, print time, layer height and a ready-to-ship date. Customers pick what the print is for (which sets the material) and a colour, and can open Fine-tune for material, quality, infill, size and supports. The price column shows the price per piece, quantity discounts from the Discount rows of the Prices tab, the total, and when the order would arrive.
- **Guest mode:** anyone can browse, get estimates and fill a cart without an account. Logging in is needed only at checkout.
- **Cart:** several models, each with its own settings and quantity. The setup fee and shipping are charged once per order.
- **Shipping:** the smallest box that fits the whole cart, a remote-area charge for J&K, Ladakh, the North East, Sikkim and the islands, and an "Arrives by" date from the pincode.
- **Checkout:** a delivery address that can be saved to the account, then prepaid UPI payment through a QR code with the amount filled in. The customer enters the 12-digit UPI reference number (UTR) so the payment can be matched to the order.

## Prices

Prices come from the **Prices** tab of the "Extrudo Pricing Controls" Google Sheet, as rows of Section, Item, Value, Unit and Notes. On GitHub Pages the order script sends the current rows with the Shop list, so a price changed in the sheet reaches the website within a minute. The `price-data` block near the end of `index.html` is a copy the site uses until the sheet answers, or if it can't be reached.

The "Update prices from sheet" button only appears when the site is opened inside Claude, so it does not show on GitHub Pages.

## Shop

The Shop tab on the website lists the shop's own designs from the **Shop** tab of the "Extrudo Pricing Controls" Google Sheet:

- Each row is one design: Rank (lower shows first; rows without a rank follow in sheet order), Hide from website, Name, Category, Description, the Drive link of its STL file, and the colour to show it in. The last four columns are filled in by the website.
- To add or change a design, edit its row, then open the website's Shop page signed in with the owner's Google account and tap **Update shop**. The owner's browser reads each new or changed STL through the order script, renders three pictures in the chosen colour, makes a lighter 3D copy, works out the size, volume and surface area used for pricing, and saves them to Drive (Extrudo > Shop pictures, which anyone with the link can view, and Extrudo > Shop previews, which stays private).
- The **Settings** tab has a "3D spin on Shop items" tick box. Ticked, customers can turn Shop designs around in 3D: the script sends their browser the lighter copy. Unticked, they see pictures only and the script refuses to send any 3D data. The STL files themselves never leave Drive.
- Shop orders need no upload: the order's Model files cell links straight to the design's STL.
- The Shop page has filters in a side column (a "Filter and sort" sheet on phones): Category, from the Category column, with an icon picked from its name; price bands; size by the longest side; and "New this week". It also has search and sorting by Featured (Rank), Newest and price.
- "New this week" and the Newest sort use the date a design first got its pictures. The order script remembers that date when pictures are made again, and sends it with the Shop list. If the script in use doesn't send it yet, those two options stay hidden.
- Sheet changes (ranks, names, categories, the 3D setting, prices) reach the website within a minute.

## Sign-in and orders

The site has two modes, set by `LIVE_CONFIG` near the top of the script in `index.html`.

- **Demo mode** (both values empty): accounts, carts and orders stay in the visitor's browser.
- **Live mode** (both values filled in): customers sign in with Google, and every new customer and order is saved to the "Extrudo Customers and Orders" sheet in the owner's Google Drive. The Orders page shows each order's payment status, order status and tracking number as the owner updates them in the sheet.

`apps-script/Code.gs` is the small Google Apps Script that receives orders and model files, and emails the shop owner about each new order (to `NOTIFY_EMAIL` in the script, or the script's own account if that's empty; Gmail doesn't notify you about mail sent to yourself). It also emails the customer an order confirmation, sent to the address in their Google sign-in. After running `turnOnPaymentEmails` once in the Apps Script editor, setting an order's Payment status to Paid in the sheet emails that customer too, once per order. It checks every request's Google sign-in token with Google and uses the email inside the token, so a customer can only add their own orders and read their own orders. Guests cannot send anything. Customers never see the sheet itself.

### Turning on live mode

1. **Google sign-in (free).** In the Google Cloud console, create a project called Extrudo. Under APIs & Services, set up the OAuth consent screen as External, with the app name Extrudo. Then go to Credentials, choose Create credentials, then OAuth client ID, then Web application. Under Authorized JavaScript origins add `https://extrudoindia.com` and `https://www.extrudoindia.com` (and `https://sainikunal90.github.io` while testing on GitHub's address), and copy the Client ID.
2. **The order script.** Open the "Extrudo Customers and Orders" sheet, then Extensions, then Apps Script. Replace the contents of `Code.gs` with `apps-script/Code.gs` from this repository. The Client ID is already filled in. Click Deploy, then New deployment, choose Web app, set "Execute as" to Me and "Who has access" to Anyone, and deploy. Google asks you to authorise your own script; choose Advanced, then "Go to Extrudo". Copy the Web app URL.
3. **The website.** Put the Client ID and the Web app URL into `LIVE_CONFIG` in `index.html` and commit.

## Limits of this version

- Carts stay in the visitor's browser until they check out. Each model's STL file waits in the browser too, then goes to the Extrudo > STL files folder in Drive after the order is placed, named with the order ID (EX1234AB.stl, or EX1234AB-2.stl for the second model). Files over 100 MB are refused. The customer's browser sends each file straight to Drive through an upload link the script creates, with a live progress bar. If the browser can't reach Drive directly, the file goes through the script instead, compressed first. While files upload, the Orders page shows an animated "Your order is being processed" card and asks the customer to stay on the page; the screen is kept awake where the browser allows it. If the page is closed or the connection drops, the upload carries on from where it stopped when the customer comes back.
- Payments are confirmed automatically only while the Extrudo Pay app (below) is running on the owner's phone with internet. Otherwise customers can enter their UPI reference number, and those orders arrive as "Payment being checked" to check by hand. Either way, the total in the sheet is what the customer's browser worked out, so check the price before printing.

## Automatic payment confirmation (Extrudo Pay)

In live mode, the checkout saves the order as "Awaiting payment" as soon as the UPI code shows. Each waiting order gets its own amount, the total plus 1 to 99 paise (for example ₹1,003.37), kept in the Pay amount column. The [Extrudo Pay](https://github.com/sainikunal90/extrudo-pay) Android app on the owner's phone reads Paytm's "payment received" notification and sends the amount to the order script, signed with a secret key. The script finds the waiting order with that amount, sets Payment status to Paid, and emails the owner and the customer. The checkout page checks every few seconds and shows "Payment successful", usually 5 to 10 seconds after the customer pays.

- Every report is logged in the **Payments** tab, matched or not.
- A whole-rupee payment (if a notification leaves out the paise) is matched only when exactly one order from the last two hours could be meant.
- Orders still "Awaiting payment" are hidden from the customer's Orders page and stop being matched after 48 hours. They can be deleted from the sheet.
- If the phone is off or offline, the customer can tap "Paid, but still waiting?" and enter the 12-digit UPI reference instead.

To set it up, update the script as in "Turning on live mode" step 2 (Deploy, Manage deployments, pencil icon, Version: New version, Deploy), then run `setUpPaymentApp` once from the Apps Script editor and copy the key it prints into the app.

## Publishing with GitHub Pages

In the repository, open Settings, then Pages. Under "Build and deployment", choose "Deploy from a branch", pick `main` and the `/ (root)` folder, and save.

The site is served at **https://extrudoindia.com**, set by the `CNAME` file in this repository. The domain is registered with Hostinger, whose DNS has four A records for `@` (185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153) and a CNAME record for `www` pointing to `sainikunal90.github.io`. The old address, `https://sainikunal90.github.io/extrudo/`, redirects to the domain. `SITE_ORIGIN` in `apps-script/Code.gs` must match the domain, because customer emails link to it and Drive accepts browser uploads only from it.
