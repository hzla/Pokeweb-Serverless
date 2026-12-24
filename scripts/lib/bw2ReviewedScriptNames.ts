import type { Bw2ScriptNames } from "../../src/pokeweb/bw2ScriptCompiler/semanticNames";

// Offsets identify blocks only in the pinned originals used by the generator.
// Work and flag keys are storage IDs. Keep public script_N entry names stable.
export const reviewedNames: Record<number, Bw2ScriptNames> = {
  14: {
    helpers: {
      0x29b: "restaurant_multi_battle", 0xba4: "start_memory_link_event", 0xdf8: "warp_to_trio_flashback",
      0x11c5: "start_monkey_show", 0x1389: "play_performer_cry", 0x13e8: "play_prize_monkey_cry",
      0x1447: "shuffle_monkeys", 0x17f0: "check_monkey_guess", 0x191b: "give_mushroom_reward",
      0x1a04: "reveal_correct_monkey", 0x1af7: "end_monkey_show",
    },
    works: {
      0x400a: "selected_brother", 0x400b: "correct_monkey", 0x400c: "monkey_show_stage", 0x400f: "memory_link_available",
      0x4020: "first_monkey_sprite", 0x4021: "second_monkey_sprite", 0x4022: "third_monkey_sprite", 0x4023: "prize_monkey_sprite",
      0x8020: "selected_monkey", 0x8021: "player_x", 0x8022: "tile_above_player_z",
      0x8023: "prize_monkey_roll", 0x8024: "shuffle_pattern",
    },
    flags: {
      409: "FLAG_MET_CHILI", 410: "FLAG_MET_CRESS", 411: "FLAG_MET_CILAN",
      461: "FLAG_MEMORY_LINK_SPOKE_TO_CHILI", 462: "FLAG_MEMORY_LINK_SPOKE_TO_CRESS", 463: "FLAG_MEMORY_LINK_SPOKE_TO_CILAN",
      942: "FLAG_HIDE_PERFORMING_MONKEYS", 2776: "FLAG_RESTAURANT_BATTLE_WON_TODAY", 2777: "FLAG_MONKEY_SHOW_WON_TODAY",
    },
    movements: {
      0xb48: "partner_victory_spin", 0xb78: "cilan_victory_spin",
      0x1da0: "opponents_step_back", 0x1dd0: "host_spin", 0x1e14: "performer_spin",
      0x1e5c: "first_monkey_enter", 0x1e6c: "second_monkey_enter", 0x1e78: "third_monkey_enter",
      0x1e8c: "first_monkey_exit", 0x1e98: "second_monkey_exit", 0x1ea4: "third_monkey_exit",
      0x1eb4: "prize_monkey_exit", 0x1ec8: "shuffle_jump_two_right", 0x1ef0: "shuffle_jump_two_left",
      0x1f18: "shuffle_jump_one_right", 0x1f64: "shuffle_jump_one_left", 0x1fb0: "shuffle_spin_in_place",
      0x1ff4: "shuffle_step_up", 0x2044: "shuffle_cross_two_right", 0x208c: "shuffle_cross_two_left",
      0x20d4: "shuffle_cross_one_right", 0x211c: "shuffle_cross_one_left",
      0x2164: "final_jump_two_right", 0x2188: "final_jump_two_left", 0x21ac: "final_jump_one_right",
      0x21d0: "final_jump_one_left", 0x21f4: "host_notice_player",
    },
  },
  58: { helpers: { 0x25a: "play_timed_sound_sequence" } },
  84: {
    helpers: {
      0x236: "run_survey_loop", 0xbfa: "count_completed_survey_flags", 0x1e49: "lookup_survey_choices",
      0x2ea3: "check_all_survey_flags", 0x6356: "select_survey_task", 0x684f: "check_survey_tasks_remaining",
      0x687c: "read_survey_task_flag", 0x6997: "count_unset_task_flags", 0x6abc: "find_first_unset_task",
      0x6bed: "lookup_survey_task_choices", 0x6d84: "lookup_survey_choice_pair",
    },
  },
  150: { helpers: { 0x2b7: "lookup_subway_value", 0x4e4: "empty_callback", 0x4e6: "empty_callback_alt" } },
  854: {
    helpers: {
      0x3eb: "meet_bianca", 0x538: "choose_starter", 0x6c6: "offer_starter_nickname",
      0xb1a: "first_battle_with_hugh", 0x1406: "offer_cgear", 0x17b9: "move_based_on_player_facing",
      0x186f: "move_with_companion_paused",
    },
  },
  856: { helpers: { 0x60c: "select_player_message" } },
  1233: { helpers: { 0x17c: "show_message_5" } },
  1238: {
    helpers: {
      0x151: "check_space_and_give_item", 0x1e5: "receive_item_and_wait", 0x262: "receive_item_with_beacon",
      0x2df: "show_bag_full", 0x2fb: "show_bag_full_and_wait", 0x30f: "play_item_received_sequence",
      0x369: "add_item_to_bag", 0x389: "add_item_to_bag_and_wait", 0x3a9: "show_obtained_item",
      0x419: "show_received_item", 0x489: "show_pocket_and_wait", 0x4a5: "show_pocket",
      0x4c9: "play_item_fanfare", 0x5cf: "start_item_pose", 0x5dd: "end_item_pose", 0x831: "award_funfest_item",
    },
    works: { 0x8008: "reward_item", 0x8009: "reward_quantity" },
  },
  1240: {
    helpers: { 0x2fb6: "collect_ground_item", 0x3020: "show_found_tm", 0x3035: "show_found_item", 0x3048: "show_ground_item_bag_full" },
    works: { 0x800c: "pickup_item", 0x800d: "pickup_quantity", 0x8008: "found_item", 0x8009: "found_quantity", 0x8020: "has_bag_space" },
  },
  1246: { helpers: { 0xc53: "run_communication_menu_loop" } },
  1247: {
    helpers: { 0xbd: "run_mart_counter", 0x202: "run_bp_counter", 0x261: "run_shard_tutor", 0x275: "choose_buy_or_sell",
      0x2cb: "open_purchase_menu", 0x30c: "open_sell_menu" },
    works: { 0x8020: "next_shop_action", 0x8021: "shop_id", 0x8022: "dialogue_mode", 0x8024: "shop_action",
      0x8025: "keep_shop_open", 0x8026: "bp_shop_choice", 0x802a: "buy_sell_choice" },
  },
  1253: {
    helpers: { 0xc9: "handle_fossil_selection", 0x412: "resume_fossil_restoration", 0x5c9: "lookup_fossil_species" },
    works: { 0x8022: "fossil_item", 0x8023: "restored_species" },
  },
  1254: { helpers: { 0x1b3: "show_message_1" } },
  1256: { helpers: { 0x38f: "lookup_prize_by_index" } },
  1257: { helpers: { 0x1d6: "check_reward_flags" } },
  1258: { helpers: { 0x421: "check_subway_eligibility", 0x2a28: "select_subway_speaker_by_zone" } },
  1280: {
    helpers: {
      0x17bc: "fade_and_restore_avenue_camera", 0x1eec: "show_avenue_and_position_camera",
      0x2238: "shop_menu_callback_1", 0x2240: "shop_menu_callback_2", 0x2248: "shop_menu_callback_3",
      0x2250: "shop_menu_callback_4", 0x2258: "shop_menu_callback_5", 0x2260: "shop_menu_callback_6",
      0x2268: "shop_menu_callback_7", 0x2270: "open_avenue_shop_menu",
    },
  },
  1282: { helpers: { 0x1f7: "talk_to_funfest_actor" } },
};
