// Empêche une console supplémentaire de s'ouvrir sous Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    docit_lib::run()
}
