const $ = (id) => document.getElementById(id);
let confirming = null; // endereço http que a pessoa ainda precisa aceitar

function reset() {
  confirming = null;
  $("warning").hidden = true;
  $("accept").checked = false;
  $("submit").disabled = false;
}

function showError(message) {
  $("error").hidden = !message;
  $("error").textContent = message ?? "";
}

fetch("/connect/state")
  .then((r) => r.json())
  .then(({ server }) => {
    if (!server) return;
    $("address").value = server;
    $("back").hidden = false;
  });

$("address").addEventListener("input", () => {
  reset();
  showError(null);
});
$("accept").addEventListener("change", () => ($("submit").disabled = !$("accept").checked));

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("submit").disabled = true;
  $("submit").textContent = "Conferindo…";
  showError(null);
  const resp = await fetch("/connect/server", { method: "POST", body: JSON.stringify({ address: confirming ?? $("address").value, acceptHttp: confirming !== null && $("accept").checked }) });
  const result = await resp.json();
  if (result.server) return location.replace("/");
  $("submit").textContent = "Conectar";
  reset();
  if (result.confirm) {
    confirming = result.confirm;
    $("warning").hidden = false;
    $("submit").disabled = true;
  } else showError(result.error);
});
