// Avertissement montré une seule fois, avant la première utilisation d'une IA qui tourne sur le PC.

import { settings } from "./settings.js";
import { modal } from "./ui.js";

let open = null;

/** Résout true si l'utilisateur veut continuer, false s'il préfère annuler. */
export function localAiNotice() {
  if (settings.get("localAiNoticeSeen")) return Promise.resolve(true);
  if (open) return open;
  open = new Promise((resolve) => {
    modal({
      title: "Une IA va tourner sur ton PC",
      icon: "Cpu",
      body: `<p>Cette IA travaille entièrement sur ton ordinateur : rien n'est envoyé sur Internet.</p>
        <p style="margin-top:10px">En échange, elle demande beaucoup au processeur et à la carte graphique. Pendant le calcul, le PC peut chauffer, ventiler fort et ralentir, surtout sur un portable.</p>
        <p style="margin-top:10px">DocIt l'arrête dès que tu cliques sur « Annuler » ou « Arrêter », et peu après la fin de la tâche. Pour qu'elle consomme moins, choisis « Économe » dans Paramètres > Intelligence artificielle.</p>`,
      actions: [
        { label: "Annuler", onClick: () => resolve(false) },
        { label: "J'ai compris", primary: true, onClick: () => { settings.set("localAiNoticeSeen", true); resolve(true); } },
      ],
      onClose: () => resolve(false),
    });
  }).finally(() => (open = null));
  return open;
}
