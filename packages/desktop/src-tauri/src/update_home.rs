use crate::update_archive::checked;
use crate::update_transaction::Plan;
use std::process::Command;

pub fn run(plan: &Plan, action: &str) -> Result<(), String> {
    checked(
        Command::new(plan.work.join("home-worker"))
            .arg("__arise-upgrade-worker")
            .arg("--desktop-home")
            .arg(plan.work.join("plan.json"))
            .arg(action),
    )
    .map_err(|_| format!("exclusive offline home {action} refused"))
}
