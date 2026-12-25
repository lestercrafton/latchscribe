// Check the sampled histories and negative controls without using the store.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/anishathalye/porcupine"
)

type request struct{ Role, Task, Key, Body string }
type reply struct {
	Spent, Cap                                         int
	Decision, Reason, Outcome, Target, Drafts, Aliases string
}
type record struct {
	Client    int
	Call, End int64
	Request   request
	Reply     reply
}
type sample struct {
	Seed, Cap int
	Ops       []record
}

var keys = []string{"x", "y", "z", "fresh"}

// The finite test catalog has three tasks, four keys and at most three drafts.
// Keep value-semantics states so alternate orderings never share mutations.
type state struct {
	Cap, Spent int
	Draft      [3]string
	Bound      [3][4]int
}

func id(n int) string { return fmt.Sprintf("d-%03d", n) }

func (s state) snapshot() reply {
	var aliases, drafts []string
	for i, value := range s.Draft[:s.Spent] {
		drafts = append(drafts, id(i+1)+"="+value)
	}
	for t, row := range s.Bound {
		for k, target := range row {
			if target > 0 {
				aliases = append(aliases, fmt.Sprintf("%c/%s=%s", 'A'+t, keys[k], id(target)))
			}
		}
	}
	sort.Strings(aliases)
	return reply{Cap: s.Cap, Spent: s.Spent, Drafts: strings.Join(drafts, ","), Aliases: strings.Join(aliases, ",")}
}

func expected(s state, r request) (state, reply) {
	if r.Role == "snapshot" {
		return s, s.snapshot()
	}
	out := reply{Spent: s.Spent, Decision: "deny", Outcome: "blocked"}
	if r.Role != "writer" {
		out.Reason = "agent_forbidden"
		return s, out
	}
	t := strings.Index("ABC", r.Task)
	k := -1
	for i, key := range keys {
		if r.Key == key {
			k = i
		}
	}
	intent := r.Task + "/" + r.Body
	if old := s.Bound[t][k]; old > 0 && s.Draft[old-1] != intent {
		out.Reason = "idempotency_conflict"
		return s, out
	}
	for i, text := range s.Draft[:s.Spent] {
		if text == intent {
			s.Bound[t][k] = i + 1
			out.Decision, out.Reason, out.Outcome, out.Target = "deduplicate", "already_applied", "reused", id(i+1)
			return s, out
		}
	}
	if s.Spent >= s.Cap {
		out.Reason = "budget_exceeded"
		return s, out
	}
	s.Draft[s.Spent] = intent
	s.Spent++
	s.Bound[t][k] = s.Spent
	out.Decision, out.Reason, out.Outcome, out.Target = "allow", "permitted", "created", id(s.Spent)
	return s, out
}

func check(h sample) int {
	m := porcupine.Model{
		Init: func() any { return state{Cap: h.Cap} },
		Step: func(st, in, out any) (bool, any) {
			next, want := expected(st.(state), in.(request))
			return want == out.(reply), next
		},
	}
	ops := make([]porcupine.Operation, len(h.Ops))
	peak := 0
	for i, e := range h.Ops {
		if e.Call > e.End || e.Client < 0 || e.Client >= 8 {
			panic("invalid interval")
		}
		r := e.Request
		if i < 17 {
			if (r.Role != "writer" && r.Role != "reviewer" && r.Role != "researcher") ||
				len(r.Task) != 1 || !strings.Contains("ABC", r.Task) ||
				(r.Key != "x" && r.Key != "y" && r.Key != "z" && r.Key != "fresh") ||
				(r.Body != "one" && r.Body != "two") {
				panic("unknown input")
			}
		} else if r.Role != "snapshot" {
			panic("missing snapshot")
		}
		n := 0
		for _, v := range h.Ops[:17] {
			if v.Call <= e.Call && v.End >= e.Call {
				n++
			}
		}
		if n > peak {
			peak = n
		}
		ops[i] = porcupine.Operation{ClientId: e.Client, Call: e.Call, Return: e.End, Input: r, Output: e.Reply}
	}
	require := func(name string, history []porcupine.Operation, want porcupine.CheckResult) {
		if got := porcupine.CheckOperationsTimeout(m, history, 5*time.Second); got != want {
			panic(fmt.Sprintf("seed %d, %s: wanted %v, got %v", h.Seed, name, want, got))
		}
	}
	require("observed", ops, porcupine.Ok)
	// Mutate independent copies. Each must be Illegal. A timeout fails the run.
	alter := func(name string, i int, f func(*porcupine.Operation)) {
		bad := append([]porcupine.Operation(nil), ops...)
		f(&bad[i])
		require(name, bad, porcupine.Illegal)
	}
	alter("reuse before creation", 16, func(o *porcupine.Operation) { o.Call, o.Return = -2, -1 })
	alter("incorrect receipt", 16, func(o *porcupine.Operation) {
		v := o.Output.(reply)
		v.Target = "d-002"
		o.Output = v
	})
	alter("extra debit", 17, func(o *porcupine.Operation) {
		v := o.Output.(reply)
		v.Spent++
		o.Output = v
	})
	for i, r := range h.Ops {
		if r.Request.Role == "reviewer" {
			alter("reviewer write", i, func(o *porcupine.Operation) {
				v := o.Output.(reply)
				v.Decision, v.Reason, v.Outcome, v.Target = "allow", "permitted", "created", id(v.Spent+1)
				o.Output = v
			})
			return peak
		}
	}
	panic("missing reviewer")
}

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	seen, peak := 0, 0
	outcomes := map[string]int{}
	for scanner.Scan() {
		var h sample
		if err := json.Unmarshal(scanner.Bytes(), &h); err != nil {
			panic(err)
		}
		if len(h.Ops) != 18 || h.Seed != seen || h.Cap != seen%3+1 {
			panic("wrong schedule")
		}
		p := check(h)
		if p > peak {
			peak = p
		}
		for _, e := range h.Ops[:17] {
			outcomes[e.Reply.Reason]++
		}
		seen++
	}
	if err := scanner.Err(); err != nil {
		panic(err)
	}
	if seen != 48 {
		panic("expected 48 histories")
	}
	json.NewEncoder(os.Stdout).Encode(map[string]any{
		"linearizable": seen, "negative_controls_rejected": 4 * seen,
		"calls": 17 * seen, "snapshots": seen, "peak_overlapping_calls": peak, "reasons": outcomes,
	})
}
