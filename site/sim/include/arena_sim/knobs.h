// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * A glue's tunables (ADR-0002 item 7), written once: a table of the fields
 * of the protocol core's own Config a scenario may change, and the two
 * functions over it that every glue's World needs. The table is the glue's;
 * this header names no protocol and no field.
 *
 *   const arena_sim::Knob<core::Config> kKnobs[] = {
 *       arena_sim::real("decayRate", &core::Config::decayRate, 0.0, 10.0),
 *       arena_sim::count("maxHops", &core::Config::maxHops, 1, 64),
 *       arena_sim::flag("statisticalPathSelection", &core::Config::statisticalPathSelection),
 *   };
 *
 * The bounds guard against a value with no meaning; they are not a
 * recommended range. The sizes of a core's bounded structures do not belong
 * in a table (golden rule 7).
 */
#ifndef ARENA_SIM_KNOBS_H
#define ARENA_SIM_KNOBS_H

#include <cmath>
#include <cstddef>
#include <string>
#include <vector>

#include "arena_sim/world.h"

namespace arena_sim {

/// One changeable field of `Config`: exactly one of the three members is set.
template <typename Config>
struct Knob {
    const char* key;
    double Config::* real;  ///< a time or another plain number
    int Config::* count;    ///< a whole number
    bool Config::* flag;    ///< written as 0 or 1
    double min;
    double max;
};

template <typename Config>
constexpr Knob<Config> real(const char* key, double Config::* field, double min, double max) {
    return {key, field, nullptr, nullptr, min, max};
}

template <typename Config>
constexpr Knob<Config> count(const char* key, int Config::* field, double min, double max) {
    return {key, nullptr, field, nullptr, min, max};
}

template <typename Config>
constexpr Knob<Config> flag(const char* key, bool Config::* field) {
    return {key, nullptr, nullptr, field, 0, 1};
}

/// The knob's value in `c`, as the number a page shows.
template <typename Config>
double readKnob(const Config& c, const Knob<Config>& k) {
    if (k.real) return c.*k.real;
    if (k.count) return static_cast<double>(c.*k.count);
    return c.*k.flag ? 1.0 : 0.0;
}

/// Every knob as a Tunable: its value in `c`, and the core's default.
template <typename Config, std::size_t N>
std::vector<Tunable> tunablesOf(const Config& c, const Knob<Config> (&knobs)[N]) {
    const Config defaults;
    std::vector<Tunable> out;
    for (const Knob<Config>& k : knobs)
        out.push_back({k.key, readKnob(c, k), readKnob(defaults, k), k.min, k.max, {},
                       k.real ? "number" : k.count ? "count" : "switch"});
    return out;
}

/// Write `value` to the knob `key` of `c`. False, and `c` unchanged, for a key
/// that is not in the table, a value outside the knob's bounds (NaN included),
/// a count that is not a whole number, or a flag that is neither 0 nor 1.
template <typename Config, std::size_t N>
bool setKnob(Config& c, const Knob<Config> (&knobs)[N], const std::string& key, double value) {
    for (const Knob<Config>& k : knobs) {
        if (key != k.key) continue;
        if (!(value >= k.min && value <= k.max)) return false;  // also refuses NaN
        if (k.real) {
            c.*k.real = value;
        } else if (k.count) {
            if (value != std::floor(value)) return false;
            c.*k.count = static_cast<int>(value);
        } else {
            if (value != 0 && value != 1) return false;
            c.*k.flag = value != 0;
        }
        return true;
    }
    return false;
}

}  // namespace arena_sim

#endif  // ARENA_SIM_KNOBS_H
