// Rewrite the exact patterns used by the Academy. This also upgrades drafts
// from older versions of the same lesson without changing their bytecode.
export function academyScriptSyntax(code: string): string {
  return code
    .replace(/^([ \t]*)msg_system (\d+), 0\n\1wait_last\n\1msg_system_close$/gm, "$1announce $2")
    .replace(/^([ \t]*)apply_movement (\w+), (:\w+)\n\1wait_movement$/gm, "$1move_actor $2, $3")
    .replace(/^([ \t]*)fade_out_black_q\n\1fade_wait\n\1map_change_core (\d+), (\d+), 0, (\d+), 1\n\1fade_in_black_q\n\1fade_wait$/gm,
      "$1warp_to zone: $2, x: $3, z: $4")
    .replace(/^([ \t]*)face_player\n\1message_actor 1024, (\d+), 0, 0\n\1yes_no_win player_choice\n\1msg_win_close_all$/gm,
      "$1player_choice = ask message: $2")
    .replace(/^(\s*(?:apply_movement|move_actor) )255(?=,)/gm, "$1ACTOR_PLAYER")
    .replace(/^(\s*(?:apply_movement|move_actor) )254(?=,)/gm, "$1ACTOR_COMPANION")
    .replace(/^(\s*(?:message_actor|msg_actor_ex) )1024(?=,)/gm, "$1CURRENT_TEXT_BANK")
    .replace(/^(\s*actor_set_g_pos [^\n]+, )1$/gm, "$1DIR_DOWN")
    .replace(/^(\s*list_menu_add \d+, )65535(?=,)/gm, "$1NO_HINT")
    .replace(/^(\s*poke_party_get_count party_count, |\s*party_count = poke_party_get_count )([02])$/gm,
      (_, prefix, mode) => prefix + (mode === "0" ? "PARTY_COUNT_ALL" : "PARTY_COUNT_BATTLE_READY"))
    .replace(/^(\s*poke_party_set_iv party_slot, )(71|72)(?=,)/gm,
      (_, prefix, field) => prefix + (field === "71" ? "IV_ATTACK" : "IV_DEFENSE"))
    .replace(/^(\s*call_trainer_battle \w+, 0, )1$/gm, "$1TRAINER_BATTLE_CONTINUE_ON_LOSS")
    .replace(/^(\s*call_wild_battle_ex [^\n]+, )257$/gm, "$1WILD_BATTLE_LEGENDARY_RETRY")
    .replace(/^(\s*if player_choice == )0$/gm, "$1ANSWER_YES")
    .replace(/^(\s*(?:if|elsif) difficulty == )([012])$/gm,
      (_, prefix, mode) => prefix + ["DIFFICULTY_EASY", "DIFFICULTY_NORMAL", "DIFFICULTY_CHALLENGE"][Number(mode)])
    .replace(/^(\s*if direction != )NORTH$/gm, "$1DIR_UP");
}
