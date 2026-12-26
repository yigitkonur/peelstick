# Decisions and the thinking behind them

Each one in the same order: what I saw, what I thought, what I chose, and what it costs.

## 1. Every shop lives in an object of its own

If one pizzeria ever sees the phone numbers of the other one's customers, the product is over. With one database and a `shop_id` filter, preventing that depends on remembering the filter in every query. Forgetting once is enough.

So every shop is a Durable Object with its own SQLite: menu, carts, orders, customers, key. Another shop's data is not in there, so there is nothing to leak. The same object also holds the live sockets and the timers, which saved a separate service for the counter screen.

The cost: "how many orders did all shops get today" is not one query.

## 2. The assistant prepares, a human confirms

If an assistant misunderstands and sends forty pizzas to a door, neither the customer nor the shop will use this again. Asking the assistant "did they confirm?" does not help, because an assistant can say yes.

So there is no tool that makes an order real. `request_order_confirmation` only makes a link. The order becomes real with the button on that page. Opening the page changes nothing, because chat apps open links by themselves to draw previews. The form is accepted from our own page only, with a seal made for that page.

The honest limit: anything that knows the link and behaves like a browser can press the button. What is closed is an assistant ordering through its tools or by claiming a yes. Without SMS or a card there is no way to tell the rest apart. The shop is the second door: it sees a phone number and can call.

## 3. The assistant never sees the phone number or the address

Whatever you give an assistant ends up in another company's chat log. And to work out a delivery, the area is enough.

So the tools have no field for them. The customer types them on the confirmation page and only the shop sees them. They are erased 30 days after the order, in the example shops after an hour, and the order itself follows a day later. Whether an address is needed is read from the stored order, not from a field in the form.

## 4. The price is calculated three times, always by the same code

A pie can cost 22 when the cart is built and 24 when the button is pressed. Sending it at the old price cheats the shop. Sending it at the new price without asking cheats the customer.

So `priceCart` runs when the cart is built, when the page opens and when the button is pressed. The form carries a fingerprint of what the customer was looking at: goods, prices, currency, tax, and whether it is made now or after the next opening. If it does not match, nothing is sent and the page shows how things are now. There is no `await` between the check and the write, so no price change can slip in between.

## 5. Open all night does not mean awake all night

Taking an order at three in the morning and saying "being prepared" is a lie. Refusing it breaks the promise on the sticker.

So an order made while the shop is closed is written for the next opening, and the time is said before anyone agrees. The shop's clock for answering starts when it opens. Ten minutes before closing, an order that no longer fits into the night follows the same rule.

## 6. Who fills in what the customer did not say

Asking for the crust every single time is tiring. Choosing between 6 and 24 roses without asking is an expensive mistake.

So an option with a usual choice gets it, and the answer says so under `assumptions`, which the assistant is told to repeat. An option without one stops the cart and returns the choices.

## 7. The shop names its delivery areas, nobody looks up a map

The first version was made for one country and carried 65,000 neighborhoods with coordinates, so that it could draw a circle around the shop. That does not travel. Every country cuts its towns differently, geocoding services are slow and rate-limited, and they would learn where every customer lives.

Then I noticed who is asking. The assistant already knows that London Fields is in Hackney. It only needs to know what the shop calls its areas. So the owner writes them down, "Greenpoint", "11222", "E8", the list travels with the menu, and the assistant picks one. The server accepts an exact name, or a full postcode inside a listed one, and otherwise returns the list. It never guesses.

The cost: the delivery time is one number for the whole area, and a wrong pick is only noticed when the shop reads the address.

## 8. A key, no password, no e-mail

A two-minute setup does not survive an e-mail confirmation. A four-digit PIN gets guessed.

So opening a shop gives a key of 24 characters, and we keep only its hash. In the login link the key stands after the `#`, a part browsers do not send to servers. A new key ends every session made with the old one.

The cost: an owner who loses both the key and the browser cannot get back in. It is the first thing to solve with real shops.

## 9. The example shop's counter is closed, a copy of it is open

With one public counter for everybody, somebody would type in their real number and the next visitor would read it.

So the two example shops accept orders by themselves and show their counter to nobody. Whoever wants to stand behind the counter gets a private copy, deleted with everything in it after 24 hours.

## 10. The demo does not pretend

A demo with canned answers looks fine even when the server is broken, and fools visitors and us alike.

So in the ready conversations only the assistant's sentences are written in advance, and the page says so. Every request goes to the shop's own MCP address and is shown with its answer. Free text goes to a real model that has nothing but the same tools.

The menu a shop types in reaches a model too, so it is treated as what a stranger wrote: one line per field, quoted where a client reads it as instructions, and a daily limit per visitor.

## 11. The look comes from the shop door

The only physical part of this product is a sticker on a door. If the sticker looks one way and the site another, an owner recognizes themselves in neither.

So the shop's sign is the same everywhere: on the page, on the sticker, at the counter. The interface borrows from the counter: paper slips, keys that go down when you press them, a sticker with a loose corner. Red acts, green is open, yellow waits.

## 12. Screen and print come out of one description

The most expensive bug is a sticker that looks right on the screen and wrong from the print shop, because by then it is on paper.

So a sticker is described once, in millimeters, and SVG and PDF are written from that. Letters are outlines, so no font can be missing. A test reads every QR code back.

The cost: the PDF is RGB. A print shop that wants CMYK converts it.

## 13. When a list is full, the oldest goes, not the newcomer

A limit on waiting carts that answers "come back later" lets one bad visitor close a shop to everybody else.

So the oldest unconfirmed cart makes room and a new one is always taken. Login has no lock for the same reason: nobody can shut an owner out by trying wrong keys, and 120 random bits are not guessed.

The cost: under heavy abuse a confirmation link can live for less than its 30 minutes.

## 14. A deleted shop's address stays empty

If a deleted shop's address could be taken again, the old sticker on the old door would one day open a stranger's menu.

So deleting removes everything at once except a mark that the address was used. A new shop with the same name gets another one.

## 15. Every shop has its own money and its own clock

Prices are integers in the currency's smallest unit, whatever that is: cents, pence, yen. Times are moments, and every sentence about them is made in the shop's own time zone, on both sides of a clock change. Where shelf prices come without tax, the total says that tax is added at the shop, because a total that turns out higher at the door is a broken promise.
