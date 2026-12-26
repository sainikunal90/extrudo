# Extrudo

Extrudo is a website for a 3D printing service in Gurgaon. Customers upload an STL file or pick a ready model, see the price change as they choose material, quality, infill and size, add several models to one cart, and pay by UPI at checkout.

The site is one file, `index.html`, plus the product videos in `media/`. It needs no build step and no server.

## What it does

- **Introduction:** the first tab and home page (`extrudoindia.com/#intro`): what Extrudo does, how ordering works and About us. One thread of filament draws a picture in each part as the page scrolls, and visitors can pick its colour. The text is in `index.html` under `view-intro`, and the drawings are in `SHAPES` in the script. The delivery days come from the Prices tab. With Reduce Motion on, everything shows finished. New visitors see the welcome box when they leave this page, not on it.
- **Estimates:** a 3D preview on a build plate, with filament weight in grams, print time, layer height and a ready-to-ship date. Customers pick what the print is for (which sets the material) and a colour, and can open Fine-tune for material, quality, infill, size and supports. The price column shows the price per piece, quantity discounts from the Discount rows of the Prices tab, the total, and when the order would arrive.
- **Guest mode:** anyone can browse, get estimates and fill a cart without an account. Logging in is needed only at checkout.
- **Cart:** several models, each with its own settings and quantity. The setup fee and shipping are charged once per order.
- **Shipping:** the smallest box that fits the whole cart, a remote-area charge for J&K, Ladakh, the North East, Sikkim and the islands, and an "Arrives by" date from the pincode.
- **Checkout:** a delivery address that can be saved to the account, then prepaid UPI payment through a QR code with the amount filled in. The customer enters the 12-digit UPI reference number (UTR) so the payment can be matched to the order.

## Returns

Everything can be returned within 7 days of delivery, by replying to the order email. The customer gets a full refund, and Extrudo pays the return shipping. In `index.html` this is said in `RETURNS` (product and Photo Lamp details), the footer, the cart summary and "Good to know" on the Photo Lamp page. Change them together.

## Prices

Prices come from the **Prices** tab of the "Extrudo Pricing Controls" Google Sheet, as rows of Section, Item, Value, Unit and Notes. On GitHub Pages the order script sends the current rows with the Shop list, so a price changed in the sheet reaches the website within a minute. The `price-data` block near the end of `index.html` is a copy the site uses until the sheet answers, or if it can't be reached.

The "Update prices from sheet" button only appears when the site is opened inside Claude, so it does not show on GitHub Pages.

## Shop

The Shop tab on the website lists the shop's own designs from the **Shop** tab of the "Extrudo Pricing Controls" Google Sheet:

- Each row is one design: Rank (lower shows first; rows without a rank follow in sheet order), Hide from website, Name, Category, Description, the Drive link of its STL file, and the colour to show it in. Columns H to K (Status, Size, Pictures, Website data) are filled in by the website. The optional columns after those are **Print timelapse (Drive link)**, **Photo scenes**, **Sizes**, **Types**, **Colours**, **Videos** and **Set price (₹)** (see Product pages).
- To add or change a design, edit its row, then open the website's Shop page signed in with the owner's Google account and tap **Update shop**. The owner's browser reads each new or changed STL through the order script, renders three pictures in the chosen colour, makes a lighter 3D copy, works out the size, volume and surface area used for pricing, and saves them to Drive (Extrudo > Shop pictures, which anyone with the link can view, and Extrudo > Shop previews, which stays private). It then makes the AI photos and the video (below).
- Each design's page shows its main picture, then its video, then the rest (AI photos before the rendered pictures). Customers swipe through them on a phone, or use the arrows and thumbnails on a computer. AI photos carry a small "AI-styled scene" label. Shop cards lead with the first AI photo, and play the video when the pointer is over them; on a phone, the card nearest the middle of the screen plays. Nothing plays for visitors who asked their device for less motion or less data.
- The **Settings** tab has a "3D spin on Shop items" tick box. Ticked, customers can turn Shop designs around in 3D: the script sends their browser the lighter copy. Unticked, they see pictures only and the script refuses to send any 3D data. The STL files themselves never leave Drive.
- The designs added on 26 December 2026 use staged 3D pictures kept in `media/shop/`, named in their Website data cell. Product pages tag them "3D preview". Replace them with photos of real prints when there are some.
- The five Toys & fidgets designs also have a short video of hands playing with them (`media/shop/<name>-play.mp4`, set as `play` in `SHOP_EXTRAS`). It is a 3D render too, so it carries the same tag. It leads on the Shop card and the product page, and the usual spin video follows it.
- Shop orders need no upload: the order's Model files cell links straight to the design's STL.
- The Shop page has filters in a side column (a "Filter and sort" sheet on phones): Category, from the Category column, with an icon picked from its name; price bands; size by the longest side; and "New this week". It also has search and sorting by Featured (Rank), Newest and price.
- "New this week" and the Newest sort use the date a design first got its pictures. The order script remembers that date when pictures are made again, and sends it with the Shop list. If the script in use doesn't send it yet, those two options stay hidden.
- Sheet changes (ranks, names, categories, the 3D setting, prices) reach the website within a minute.

## Product pages

Every design in the Shop tab has its own page, at a link like `extrudoindia.com/#shop/twist-pen-cup-3d54`. The four characters at the end are the design's code, so links keep working if you rename it. Each size, type and colour has its own SKU (`TPC-3D5-L-PETG-RED`) and its own link, and the SKU is written on the order.

These columns of the Shop tab decide what a page offers. All are optional:

- **Sizes:** `Small 75%, Regular 100%, Large 125%`, where 100% is the STL as it is. Leave it empty for exactly those three, or type `One size` for designs that must fit something. Sizes too big for the 256 mm bed are left out.
- **Types:** the plastics it can be printed in, such as `PLA, PETG`. Empty means every Material row of the Prices tab.
- **Colours:** such as `Fern green, Graphite`. Empty means all of them. The colour list itself is `COLOURS` in `index.html`.
- **Videos:** your own videos of the design, as YouTube links or Drive links shared with "Anyone with the link", separated by commas. They come after the design's made video.
- **Set price (₹):** a fixed price for one piece at 100% size, for complete products with more in the box than the print. Empty means the price is worked out from the Prices tab as usual. Discounts for more pieces still apply, and the page leaves out "Set your own size, quality or infill". This column needs the updated order script; until then the price in `SHOP_EXTRAS` is used.

Designs named alike before a comma, like "Gridfinity Bin, Small" and "Gridfinity Bin, Long", are shown as sizes of one product: each page links to the others.

`SHOP_EXTRAS` in `index.html` holds the videos of the designs (and the sizes of the first eight), so their pages are complete even before the order script is updated. The sheet's columns win once the script sends them, and a video made by Update shop replaces the one in `media/`.

### Dog lithophane lamps

The three lamps (Round, Smiling, With Collar) are complete products: picture, frame or stand, and light. Their real photos, videos and light 3D copies are in `media/dog-lamp-*`, and their price, box contents and details are in `SHOP_EXTRAS`. A price in the sheet's Set price column wins over the one in `SHOP_EXTRAS`. The 3D view shows the glowing picture on the frame, which changes with the colour the customer picks.

Their rows link to a plain 3D copy of the lamp, used only for size and weight. The files to print (frame body, back cap, diffuser sheet, round stand) are beside it in Drive. The picture panels are separate files.

## Photo Lamp

The Photo Lamp tab (`extrudoindia.com/#photo-lamp`) lets a customer put their own photo in the framed or the round lamp. They add a photo, drag and zoom it in a live preview, switch the light on and off or turn the lamp in 3D, pick a colour and add it to the cart.

- **Print file:** the browser turns the photo into a panel that fits the lamp's existing parts, and sends it with the order as an STL, like any uploaded model (`EX….stl` in the STL files folder). The photo itself never leaves the customer's browser. Print the panel in white PLA at 100% infill with 0.12 mm layers, standing on its edge with a brim.
  - Framed: 108 × 145 mm, 0.6 to 2.2 mm thick in the picture, with a 3 mm edge for the frame's slot. The smooth side faces out, so the picture is mirrored in the file.
  - Round: a 120 mm disc, 0.8 to 3 mm thick in the picture, with a 5 mm rim. The relief side faces out.
- **The other parts** (frame body, cap, diffuser, round stand) are the dog lamps' print files in Drive.
- **Price:** the same as the dog lamps. Framed follows the "Smiling" row and round follows the "Round" row of the Shop tab, or `LAMPS` in `index.html` when those rows have no Set price.
- **Preview:** drawn from the same data as the print file, in colours measured from photos of finished lamps (`GLOW` in `index.html`), on the pictures in `media/photo-lamp/`.
- **For the owner:** signed in with the owner's Google account, the page also shows "Save the panel STL", for test prints.

- **Ready-made lamps:** the dog lamps are listed on this page, not in the Shop. To add another, give its row in the Shop tab the Category `Photo lamp`. Its own page and link work as before.
- **Recent lamp orders:** the last 10 orders that are Paid and have a lamp in them, with the lamp, its colour, the day and the Order status. Customers' names, places and photos are never sent to the website. The part stays hidden until there's an order to show, except for the owner. It needs the order script from 26 December 2026 or later.
- **Power:** the light has a USB-A plug. The power adaptor isn't included (`LAMP_POWER` in `index.html`, and "Good to know" on the page).

The rest works with the order script as it is, old or new.

## Customer reviews

Customers who bought a design can review it on its page: stars, a headline, text and up to 4 photos. The order must be Paid, and its Order status Shipped or Delivered. The Orders page then shows a Review button for it. Each customer has one review per design, which they can edit or delete. Every review shown is from a verified buyer.

Reviews are kept in a **Reviews** tab that the order script adds to the "Extrudo Customers and Orders" sheet with the first review, and you get an email about each new one. Reviews show straight away. In the Reviews tab you can:

- type an answer in **Reply from Extrudo**, which shows under the review;
- tick **Hide from website** for spam or abuse. Don't hide a review for being critical: India's standard for online reviews (IS 19000:2022) asks shops not to.

Customers' email addresses and order numbers stay in the sheet. Review photos are made smaller in the customer's browser, which also removes any location saved in them, and are kept in Extrudo > Shop pictures.

The order script needs updating once for reviews to work (Deploy, Manage deployments, pencil icon, Version: New version, Deploy). Until then, product pages say "No reviews yet" and leave out the button. The script also adds a "Shop items" column to the Orders tab, which it uses to check who bought what.

## AI photos and videos

Update shop also makes, for each design:

- **Four AI photos.** The browser renders a clean picture of the real 3D model, and the order script asks Google's Gemini image model to place that exact object in a real-looking scene: one that suits the category (a desk, a drawer, a balcony shelf, festive table), held in a hand, a close-up of the print layers, and sitting on a printer's build plate. The prompt includes the design's real size in mm so the scene is at a believable scale. Type your own ideas in the **Photo scenes** column, separated by semicolons; the first idea replaces the first scene, and so on. Changing an idea remakes only that photo.
- **A 12-second video**, made in the owner's browser from the real 3D model and the AI photos, at no cost. It opens with the print building up on the bed, then a slow 360° spin, quick cuts through the photos (or the design in four other colours, when there are no AI photos) on a 120 BPM beat (any 120 BPM song lines up in Instagram's editor), a closer spin, and ends on the main photo. If the row has a **Print timelapse** link (the Elegoo camera's timelapse, uploaded to your Drive, under 100 MB), the video opens with that instead. Each video is made twice: square for the website, and 9:16 for Reels. Both are in Extrudo > Shop pictures and linked in the Pictures column ("Video" and "Reel 9:16").

The Shop tools box on the website (only the owner sees it) has a "Photos and videos" list: tap ↻ on any AI photo to make it again, or "Make the video again". A new STL or a new picture colour remakes everything for that design.

Check each AI photo before relying on it: Gemini usually keeps the object as it is, but it can change small details. Remake any that look wrong.

### Turning on AI photos

1. Go to [aistudio.google.com](https://aistudio.google.com), sign in with the account that owns the order script, and create an API key (Get API key). Image models have no free tier, so open Billing there and link a billing account to the key's project.
2. In the Apps Script editor, open Project Settings (the gear), scroll to Script properties, and add `GEMINI_API_KEY` with the key as its value.
3. Update the script from `apps-script/Code.gs` and publish it (Deploy, Manage deployments, pencil icon, Version: New version, Deploy).
4. Choose `testAiPhotos` in the function list and click Run. It makes one test picture and says in the log whether AI photos work.
5. Open the website's Shop page signed in as the owner and tap Update shop.

Cost: about ₹6 per AI photo with `gemini-3.1-flash-image-preview` (about ₹25 for a design's four). To spend about half that, move `gemini-2.5-flash-image` to the front of `AI_IMAGE_MODELS` in the script. The script tries the models in that list in order, so if Google renames or retires one, the next is used. Without a key, the Shop keeps its rendered pictures and still gets videos.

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
