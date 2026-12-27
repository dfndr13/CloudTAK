<template>
    <div
        class='simtak simtak-panel'
        :class='{ "st-peek": !ex && state.step > 1 }'
    >
        <div class='st-head'>
            <h1 :title='ex?.title'>
                <span>SimTAK</span>{{ ex ? short(ex.title) : 'Training' }}
            </h1>
            <span
                v-if='ex?.live'
                class='st-badge st-on'
                :title='`Everyone in ${ex.live.channel} sees this exercise`'
            >LIVE</span>
            <span
                v-else
                class='st-badge'
                title='Only you see this exercise. Nothing is sent to TAK.'
            >DRY RUN</span>
            <button
                v-if='ex ? state.timeline : state.picked && !build.own'
                type='button'
                class='st-second st-icon'
                title='Trainer sheet: the whole plan on paper'
                @click='openSheet'
            >
                <IconClipboardList :size='18' />
            </button>
            <button
                type='button'
                class='st-second st-icon'
                title='Close'
                @click='close'
            >
                <IconX :size='18' />
            </button>
        </div>

        <template v-if='ex'>
            <div
                v-if='ex.status === "failed"'
                class='st-body'
            >
                <div
                    class='st-error'
                    role='alert'
                    v-text='ex.error'
                />
                <button
                    type='button'
                    class='st-second'
                    :disabled='state.busy'
                    @click='stop'
                >
                    Close
                </button>
            </div>
            <div
                v-else-if='ex.status === "waiting"'
                class='st-body'
            >
                <div
                    v-if='state.error'
                    class='st-error'
                    role='alert'
                    v-text='state.error'
                />
                <div
                    class='st-tap done'
                    role='status'
                >
                    {{ ex.startsIn === 0 ? 'Waiting for room on the server' : `Starts ${timeIn(ex.startsIn ?? 0)}, in ${countdown(ex.startsIn ?? 0)}` }}
                </div>
                <p class='st-muted'>
                    {{ ex.loop ? 'It starts again each time it ends. ' : '' }}You can close CloudTAK. Open it within 10 minutes after the start, or the exercise stops.
                </p>
                <button
                    type='button'
                    :disabled='state.busy'
                    @click='startNow'
                >
                    Start now
                </button>
                <button
                    type='button'
                    class='st-stop'
                    :disabled='state.busy'
                    @click='stop'
                >
                    Cancel the start
                </button>
            </div>
            <template v-else>
                <div
                    v-if='ex.live?.error'
                    class='st-error'
                    role='alert'
                    v-text='ex.live.error'
                />
                <div class='st-play'>
                    <button
                        v-if='ex.status === "paused"'
                        type='button'
                        class='st-icon'
                        title='Resume'
                        :disabled='state.busy'
                        @click='resume'
                    >
                        <IconPlayerPlayFilled :size='18' />
                    </button>
                    <button
                        v-else
                        type='button'
                        class='st-second st-icon'
                        title='Pause'
                        :disabled='state.busy || ex.status !== "playing"'
                        @click='pause'
                    >
                        <IconPlayerPauseFilled :size='18' />
                    </button>
                    <span
                        class='st-clock'
                        role='status'
                    >{{ state.jumpTo !== null ? `Jumping to ${clock(state.jumpTo)}…` : ex.startsIn !== null ? `Starts again in ${countdown(ex.startsIn)}` : `${ex.round > 1 && ex.status === "playing" ? `Round ${ex.round}` : STATUS[ex.status] ?? ex.status} ${clock(ex.elapsed)}` }}</span>
                    <button
                        type='button'
                        class='st-second'
                        @click='zoomTo'
                    >
                        Zoom
                    </button>
                    <button
                        type='button'
                        class='st-stop'
                        :disabled='state.busy'
                        @click='stop'
                    >
                        Stop
                    </button>
                </div>
                <SimtakScene v-if='!wide' />
                <div class='st-speed'>
                    <span class='st-muted'>Speed</span>
                    <div class='st-segmented'>
                        <button
                            v-for='n in SPEEDS'
                            :key='n'
                            type='button'
                            :aria-pressed='ex.speed === n'
                            :disabled='state.busy || ex.status === "finished"'
                            @click='setSpeed(n)'
                        >
                            {{ n }}×
                        </button>
                    </div>
                    <button
                        v-if='!ex.live'
                        type='button'
                        class='st-second st-follow'
                        :aria-pressed='ex.loop'
                        :title='ex.loop ? "It starts again each time it ends. Press to stop that" : "Start again each time it ends"'
                        :disabled='state.busy'
                        @click='setLoop(!ex.loop)'
                    >
                        Loop
                    </button>
                </div>
                <div
                    class='st-tabs'
                    role='tablist'
                >
                    <button
                        v-for='t in tabs'
                        :key='t'
                        type='button'
                        role='tab'
                        :aria-selected='tab === t'
                        @click='chosen = t'
                    >
                        {{ t }}
                        <IconAlertTriangle
                            v-if='t === "Units" && alarm.size'
                            class='st-alarm'
                            :size='16'
                        />
                        <span
                            v-if='t !== "Timeline"'
                            class='st-count'
                        >{{ t === 'Units' ? ex.units.length : ex.comms.length }}</span>
                    </button>
                </div>
                <div
                    v-if='tab === "Timeline"'
                    class='st-body p-0 gap-0 overflow-hidden'
                >
                    <div class='st-segmented m-2'>
                        <button
                            type='button'
                            :aria-pressed='view === "lanes"'
                            @click='view = "lanes"'
                        >
                            Lanes
                        </button>
                        <button
                            type='button'
                            :aria-pressed='view === "heights"'
                            @click='view = "heights"'
                        >
                            Heights
                        </button>
                        <button
                            type='button'
                            :aria-pressed='view === "list"'
                            @click='view = "list"'
                        >
                            List
                        </button>
                    </div>
                    <SimtakTimeline
                        class='flex-grow-1'
                        :view='view'
                    />
                </div>
                <div
                    v-else
                    class='st-body'
                >
                    <div
                        v-if='state.error'
                        class='st-error'
                        role='alert'
                        v-text='state.error'
                    />
                    <template v-if='tab === "Messages"'>
                        <p
                            v-if='!ex.comms.length'
                            class='st-muted'
                        >
                            None yet
                        </p>
                        <div
                            v-for='(m, i) in [...ex.comms].reverse()'
                            :key='ex.comms.length - i'
                            class='st-message'
                        >
                            <time>{{ clock(m.t) }}</time><b>{{ m.from }}:</b> {{ m.text }}
                        </div>
                    </template>
                    <template v-else>
                        <div
                            v-for='c in ex.conflicts.filter((x) => x.now)'
                            :key='`${c.a} ${c.b}`'
                            class='st-conflict'
                            role='status'
                        >
                            <IconAlertTriangle :size='18' />
                            <span><b>Too close: {{ c.names.join(' and ') }}</b><br>{{ feet(c.distance) }} apart, {{ feet(c.height) }} in height</span>
                        </div>
                        <ul class='st-list'>
                            <li
                                v-for='u in byHeight'
                                :key='u.uid'
                                :class='{ "st-red": alarm.has(u.uid) || u.alert }'
                            >
                                <SimtakPicture
                                    v-bind='{ icon: u.icon, color: u.color }'
                                />
                                <span class='st-name'>{{ u.callsign }} <span class='st-muted'>{{ u.label }}</span><b
                                    v-if='u.alert'
                                    class='st-on'
                                >{{ ALERTS[u.alert] }}</b><b
                                    v-if='u.link'
                                    class='st-on st-link'
                                >{{ linkText(u) }}</b></span>
                                <span class='text-end text-nowrap'>
                                    <b v-if='u.air'>{{ heightText(u) }}</b>
                                    <span class='st-muted d-block'>{{ u.moving ? `${Math.round(u.speed * 2.237)} mph` : 'still' }}{{ u.heading !== null && !u.link ? ` · hdg ${String(u.heading).padStart(3, '0')}` : '' }}</span>
                                </span>
                                <button
                                    type='button'
                                    class='st-other'
                                    :title='`Give ${u.callsign} an order`'
                                    :aria-expanded='ordering === u.uid'
                                    @click='openOrder(u.uid)'
                                >
                                    Order
                                </button>
                                <button
                                    type='button'
                                    class='st-other'
                                    :title='u.alert ? `Cancel the alert of ${u.callsign}` : `${u.callsign} presses its emergency button`'
                                    :aria-expanded='alerting === u.uid'
                                    :disabled='state.busy'
                                    @click='u.alert ? alert(u.uid, null) : (alerting = alerting === u.uid ? "" : u.uid, ordering = "")'
                                >
                                    {{ u.alert ? 'Cancel' : '911' }}
                                </button>
                                <form
                                    v-if='ordering === u.uid'
                                    class='st-orderbox'
                                    @submit.prevent='send(u.uid)'
                                >
                                    <div
                                        v-if='u.link'
                                        class='st-kinds'
                                    >
                                        <button
                                            type='button'
                                            :disabled='state.busy'
                                            @click='give(u.uid, { kind: "restore" })'
                                        >
                                            {{ u.link.drone ? 'Restore link' : 'Back in contact' }}
                                        </button>
                                    </div>
                                    <div
                                        v-else
                                        class='st-kinds'
                                        role='group'
                                        :aria-label='u.type.startsWith("uas_") ? "Lost link" : "Lost contact"'
                                    >
                                        <span
                                            v-if='u.type.startsWith("uas_")'
                                            class='st-muted'
                                        >Lost link:</span>
                                        <button
                                            v-for='(name, kind) in LIVE_LINK(u.type)'
                                            :key='kind'
                                            type='button'
                                            :disabled='state.busy'
                                            @click='give(u.uid, { kind: "link", behavior: String(kind).slice(5) as "home" | "hold" | "silent" })'
                                            v-text='name'
                                        />
                                    </div>
                                    <div
                                        v-if='u.air'
                                        class='st-line'
                                    >
                                        <input
                                            v-model='typedOrder'
                                            type='text'
                                            maxlength='120'
                                            autocomplete='off'
                                            :aria-label='`Order for ${u.callsign}`'
                                            placeholder='turn left 270, climb 1500'
                                        >
                                        <button
                                            type='submit'
                                            :disabled='state.busy'
                                        >
                                            Send
                                        </button>
                                    </div>
                                    <p
                                        v-if='u.air'
                                        class='st-muted'
                                    >
                                        {{ EXAMPLES }}
                                    </p>
                                    <p
                                        v-if='told.text'
                                        :class='told.bad ? "st-error" : "st-muted"'
                                        role='status'
                                    >
                                        {{ told.text }}
                                    </p>
                                </form>
                                <div
                                    v-if='alerting === u.uid && !u.alert'
                                    class='st-kinds'
                                >
                                    <button
                                        v-for='(name, kind) in ALERTS'
                                        :key='kind'
                                        type='button'
                                        :disabled='state.busy'
                                        @click='press(u.uid, String(kind))'
                                        v-text='name'
                                    />
                                </div>
                            </li>
                        </ul>
                        <div class='st-limits'>
                            <span>Too close is within</span>
                            <label><input
                                v-model='typed.distance'
                                type='number'
                                min='0'
                                max='100000'
                                step='100'
                                aria-label='Feet apart'
                                @change='limit'
                            > ft</label>
                            <span>and</span>
                            <label><input
                                v-model='typed.height'
                                type='number'
                                min='0'
                                max='50000'
                                step='50'
                                aria-label='Feet in height'
                                @change='limit'
                            > ft in height</label>
                        </div>
                        <p class='st-muted'>
                            Heights are above the ground. For training only, not for separating real aircraft. Aircraft at ground level are not checked.
                        </p>
                    </template>
                    <p
                        v-if='ex.live'
                        class='st-muted mt-auto'
                    >
                        Everyone in {{ ex.live.channel }} sees this. {{ ex.live.sent.toLocaleString() }} updates sent. Messages, lines and 911 alerts stay on your screen. Stop removes everything.
                    </p>
                    <p
                        v-else
                        class='st-muted mt-auto'
                    >
                        Only you see this. {{ ex.messages.toLocaleString() }} updates would have gone to TAK.
                    </p>
                </div>
            </template>
        </template>

        <SimtakBuild
            v-else-if='build.own'
            @saved='wanted = MINE'
        />

        <template v-else>
            <div class='st-steps-head'>
                <h2>New exercise · {{ STEPS[state.step - 1] }}</h2>
                <ol class='st-steps'>
                    <li
                        v-for='(name, i) in STEPS'
                        :key='name'
                        :class='{ done: i + 1 < state.step, now: i + 1 === state.step }'
                        v-text='name'
                    />
                </ol>
            </div>
            <div
                ref='body'
                class='st-body'
            >
                <div
                    v-if='state.error'
                    class='st-error'
                    role='alert'
                    v-text='state.error'
                />
                <template v-if='state.step === 1'>
                    <p class='st-muted'>
                        What kind of exercise? Pick one, then put it anywhere on the map. Only you see it, unless you choose a training channel before you press Play.
                    </p>
                    <div class='st-segmented flex-shrink-0'>
                        <button
                            v-for='g in groups'
                            :key='g'
                            type='button'
                            :aria-pressed='g === group'
                            @click='group = g'
                            v-text='g'
                        />
                    </div>
                    <template v-if='group === MINE'>
                        <div class='d-flex gap-2'>
                            <button
                                type='button'
                                class='flex-fill'
                                @click='startNew'
                            >
                                New scenario
                            </button>
                            <button
                                type='button'
                                class='st-second flex-fill'
                                @click='file?.click()'
                            >
                                Open a file
                            </button>
                            <input
                                ref='file'
                                type='file'
                                accept='.json,application/json'
                                hidden
                                @change='opened'
                            >
                        </div>
                        <div
                            v-for='s in build.mine'
                            :key='s.id'
                            class='st-mine'
                        >
                            <button
                                type='button'
                                class='st-card'
                                :aria-pressed='state.picked === `own ${s.id}`'
                                @click='chooseMine(s.id)'
                            >
                                <b v-text='s.own.title' />
                                <span>{{ s.own.units.length }} unit{{ s.own.units.length === 1 ? '' : 's' }} · {{ Math.round(s.own.duration / 60000) }} min{{ s.own.scenes?.length ? ` · ${String(s.own.scenes.length)} scene${s.own.scenes.length === 1 ? '' : 's'}` : '' }}</span>
                            </button>
                            <div
                                v-if='state.picked === `own ${s.id}`'
                                class='d-flex gap-2'
                            >
                                <button
                                    type='button'
                                    class='st-second flex-fill'
                                    @click='editMine(s.id)'
                                >
                                    Change
                                </button>
                                <button
                                    type='button'
                                    class='st-second flex-fill'
                                    @click='download(s.id)'
                                >
                                    Download
                                </button>
                                <button
                                    type='button'
                                    class='st-stop flex-fill'
                                    @click='erase(s.id)'
                                >
                                    {{ erasing === s.id ? 'Really?' : 'Delete' }}
                                </button>
                            </div>
                        </div>
                        <p class='st-muted'>
                            They are kept in this browser. Download one to keep it safe, or to use it somewhere else.
                        </p>
                        <p class='st-muted'>
                            To start from a ready-made one, pick it, put it on the map, and press Make it my own in the last step.
                        </p>
                    </template>
                    <button
                        v-for='s in shown'
                        :key='s.id'
                        type='button'
                        class='st-card'
                        :aria-pressed='s.id === state.picked'
                        @click='pick(s.id)'
                    >
                        <b v-text='short(s.title)' />
                        <span v-text='s.about' />
                        <span>{{ s.units }} units · {{ minutes(s) }} min{{ s.scenes ? ` · ${String(s.scenes)} scenes` : '' }}</span>
                    </button>
                    <button
                        v-if='state.picked'
                        type='button'
                        class='st-second flex-shrink-0'
                        @click='openSheet'
                    >
                        Trainer sheet
                    </button>
                </template>
                <template v-else-if='state.step === 2'>
                    <div
                        class='st-tap'
                        :class='{ done: !state.placing && state.place }'
                    >
                        {{ state.placing ? 'Click the map where the middle of the exercise should be.' : 'Placed. The map shows where everything starts.' }}
                    </div>
                    <button
                        v-if='picked?.place'
                        type='button'
                        :class='{ "st-second": state.place }'
                        @click='placeAt(picked.place)'
                    >
                        Put it in {{ picked.place.name }}
                    </button>
                    <button
                        v-if='!state.placing'
                        type='button'
                        class='st-second'
                        @click='startPlacing'
                    >
                        Move it
                    </button>
                    <button
                        v-if='state.place'
                        type='button'
                        class='st-second'
                        @click='zoomTo'
                    >
                        Zoom to it
                    </button>
                </template>
                <template v-else-if='state.step === 3'>
                    <label class='st-field'>
                        Turn it to fit the ground: <b>{{ state.turn }}°</b>
                        <input
                            type='range'
                            min='0'
                            max='355'
                            step='5'
                            :value='state.turn'
                            @input='setTurn(Number(($event.target as HTMLInputElement).value))'
                        >
                    </label>
                    <button
                        type='button'
                        class='st-second'
                        @click='zoomTo'
                    >
                        Zoom to it
                    </button>
                    <p
                        v-if='picked'
                        class='st-muted'
                    >
                        <b>{{ picked.title }}</b><br>{{ picked.about }} {{ picked.units }} units, {{ minutes(picked) }} min.
                    </p>
                    <p class='st-muted'>
                        Something in an odd place, like water in a field? Press Next to move it.
                    </p>
                    <SimtakLive />
                    <button
                        type='button'
                        :disabled='state.busy || !playReady()'
                        @click='play'
                    >
                        <IconPlayerPlayFilled :size='16' /> Just go with it
                    </button>
                </template>
                <template v-else>
                    <div
                        class='st-tap'
                        :class='{ done: !chosenName }'
                    >
                        {{ chosenName ? `Click the map where ${chosenName} should be.` : 'Drag anything on the map to where it makes sense, or pick it here and then click the map.' }}
                    </div>
                    <p class='st-muted'>
                        Everything moves by itself. Whole scenario moves it all except the units: put those where you want them, or find staging spots. Edit changes the name and icon of anything, and the type or height of a unit.
                    </p>
                    <button
                        type='button'
                        :disabled='state.finding'
                        @click='findSpots'
                    >
                        {{ state.finding ? 'Looking…' : 'Find staging spots' }}
                    </button>
                    <p
                        v-if='state.missing'
                        class='st-muted'
                    >
                        {{ state.missing }}
                    </p>
                    <p
                        v-if='Object.keys(state.staged).length'
                        class='st-muted'
                    >
                        Likely places only: nobody checked for wires, traffic or permission. Map data © OpenStreetMap, OpenMapTiles, OpenFreeMap; OurAirports.
                    </p>
                    <div class='d-flex gap-2'>
                        <button
                            type='button'
                            class='st-second flex-fill'
                            @click='zoomTo'
                        >
                            Zoom to it
                        </button>
                        <button
                            type='button'
                            class='st-second flex-fill'
                            :disabled='!Object.keys(state.moves).length'
                            @click='putBack'
                        >
                            Put all back
                        </button>
                    </div>
                    <button
                        type='button'
                        class='st-second'
                        :disabled='build.busy'
                        @click='editChosen'
                    >
                        Make it my own
                    </button>
                    <div
                        class='st-pick'
                        role='group'
                        aria-label='Things to move'
                    >
                        <div class='st-row'>
                            <button
                                type='button'
                                :aria-pressed='state.moving === MIDDLE'
                                @click='choose(MIDDLE)'
                            >
                                <span
                                    class='st-dot'
                                    :style='{ background: "#ffffff" }'
                                />
                                <span class='st-name'>Whole scenario<small>the units stay where they are</small></span>
                            </button>
                        </div>
                        <div
                            v-for='i in movable'
                            :key='i.item'
                            class='st-row'
                        >
                            <button
                                type='button'
                                :aria-pressed='state.moving === i.item'
                                @click='choose(i.item)'
                            >
                                <SimtakPicture
                                    v-bind='lookOf(i)'
                                />
                                <span class='st-name'>{{ i.label || i.kind }}<small v-if='state.edits[i.item]'>{{ changeText(i.item) }}</small><small v-if='state.staged[i.item]'>{{ spotText(i.item) }}</small><small v-if='i.kind !== "unit" && underneath(i.item).length'>same spot as {{ underneath(i.item).join(', ') }}</small></span>
                                <span
                                    v-if='state.moves[i.item] && !state.staged[i.item] && !(i.kind === "unit" && state.stagedMoves.includes(i.item))'
                                    class='st-muted'
                                >moved</span>
                            </button>
                            <button
                                v-if='(state.staged[i.item]?.spots.length ?? 0) > 1'
                                type='button'
                                class='st-other'
                                :title='`Another place for ${i.label}`'
                                @click='nextSpot(i.item)'
                            >
                                Other
                            </button>
                            <button
                                type='button'
                                class='st-other'
                                :aria-expanded='editing === i.item'
                                :title='i.kind === "unit" ? `Change the name, type or height of ${i.label}` : `Change the name of ${i.label}`'
                                @click='editing = editing === i.item ? null : i.item'
                            >
                                Edit
                            </button>
                            <SimtakEdit
                                v-if='editing === i.item'
                                :key='`edit${i.item}`'
                                :item='i.item'
                                @done='editing = null'
                            />
                        </div>
                    </div>
                </template>
                <SimtakLive v-if='state.step === 4' />
                <p
                    v-if='state.version && state.step === 1'
                    class='st-muted'
                >
                    SimTAK {{ state.version }}
                </p>
            </div>
            <div class='st-foot'>
                <button
                    type='button'
                    class='st-second'
                    @click='cancel'
                >
                    Cancel
                </button>
                <button
                    type='button'
                    class='st-second'
                    :disabled='state.step === 1'
                    @click='goTo(state.step - 1)'
                >
                    Back
                </button>
                <button
                    v-if='state.step < 4'
                    type='button'
                    :disabled='state.step === 1 ? !state.picked : !state.place'
                    @click='goTo(state.step + 1)'
                >
                    Next
                </button>
                <button
                    v-else
                    type='button'
                    :disabled='!state.picked || !state.place || state.busy || !playReady()'
                    @click='play'
                >
                    <IconPlayerPlayFilled :size='16' /> {{ when.later && !live.on ? 'Set' : 'Play' }}
                </button>
            </div>
        </template>
        <SimtakSheet />
    </div>
</template>

<script setup lang='ts'>
import { computed, onMounted, onUnmounted, reactive, ref, useTemplateRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { IconAlertTriangle, IconClipboardList, IconPlayerPauseFilled, IconPlayerPlayFilled, IconX } from '@tabler/icons-vue';
import SimtakBuild from './SimtakBuild.vue';
import SimtakEdit from './SimtakEdit.vue';
import SimtakLive from './SimtakLive.vue';
import SimtakScene from './SimtakScene.vue';
import SimtakSheet from './SimtakSheet.vue';
import SimtakTimeline from './SimtakTimeline.vue';
import { build, choose as chooseMine, download, editChosen, editMine, loadMine, openFile, remove, startNew } from './build.ts';
import { EXAMPLES, parseOrder } from './orders.ts';
import type { Order } from './orders.ts';
import { ALERTS, alert, choose, countdown, linkKinds, linkText, order, clock, feet, findSpots, goTo, heightText, live, loadScenarios, nextSpot, openSheet, panelOpen, pause, pick, placeAt, placedItems, play, playReady, putBack, reset, resume, setLimits, setLoop, setSpeed, setTurn, startNow, startPlacing, state, stop, timeIn, tooClose, underneath, when, zoomTo } from './store.ts';
import type { Scenario } from './store.ts';
import { lookOf, MIDDLE } from './layers.ts';
import SimtakPicture from './SimtakPicture.vue';
import { wide } from './wide.ts';

const STATUS: Record<string, string> = { starting: 'Starting', playing: 'Playing', paused: 'Paused', finished: 'Finished' };
const SPEEDS = [1, 2, 5, 10];
const STEPS = ['Scenario', 'Place', 'Turn', 'Adjust'];

const router = useRouter();
const body = useTemplateRef<HTMLElement>('body');
const ex = computed(() => state.exercise);
const picked = computed(() => state.scenarios.find((s) => s.id === state.picked));
const MINE = 'Custom';
const groups = computed(() => [...new Set(state.scenarios.map((s) => s.group)), MINE]);
const wanted = ref(state.own ? MINE : picked.value?.group ?? '');
const group = computed({ get: () => wanted.value || groups.value[0], set: (g: string) => { wanted.value = g; } });
const shown = computed(() => state.scenarios.filter((s) => s.group === group.value));
/** "Flood rescue 4 — Priority rescue" without its group and number */
const short = (title: string) => title.split(' — ').pop() ?? title;
const minutes = (s: Scenario) => Math.round(s.duration / 60000);

// The timeline is at the bottom of the map when there is room for it
const tabs = computed(() => wide.value ? ['Messages', 'Units'] : ['Messages', 'Units', 'Timeline']);
const chosen = ref('Messages');
const tab = computed(() => tabs.value.includes(chosen.value) ? chosen.value : 'Messages');
const view = ref<'lanes' | 'heights' | 'list'>('lanes');

/** Highest first, so the list reads like the stack of aircraft; those on the ground below */
const byHeight = computed(() => [...(state.exercise?.units ?? [])].sort((a, b) => b.alt - a.alt || Number(b.air) - Number(a.air)));
const alarm = computed(tooClose);
// Kept apart from the limits in use: the report every second must not undo what is being typed
const typed = reactive({ ...state.limits });
watch([() => state.limits.distance, () => state.limits.height], ([distance, height]) => { Object.assign(typed, { distance, height }); });
function limit(): void {
    // An emptied field is '', whatever its type says
    if (Object.values(typed).every((n) => typeof n === 'number' && n >= 0)) void setLimits({ ...typed });
    else Object.assign(typed, state.limits);
}
// What happened first, then the units
const editing = ref<number | null>(null);
/** What a unit was and is now */
function changeText(item: number): string {
    const was = state.units.find((u) => u.item === item), now = state.edits[item];
    if (!now) return '';
    const old = state.preview.find((i) => i.item === item), icon = now.icon !== undefined && now.icon !== old?.icon ? 'other icon' : '';
    if (!was) return [now.callsign !== old?.label ? `was ${old?.label ?? ''}` : '', icon].filter(Boolean).join(', ');
    const type = state.types.find((t) => t.id === now.type)?.label ?? now.type;
    return [now.callsign !== was.callsign ? `was ${was.callsign}` : '', now.type !== was.type ? `now ${type}` : '', icon, now.heights.some((h, i) => h !== was.heights[i][1]) ? 'other heights' : '', now.alerts && JSON.stringify(now.alerts) !== JSON.stringify(was.alerts) ? `${String(now.alerts.length)} alert${now.alerts.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
}
const movable = computed(() => placedItems().sort((a, b) => Number(a.kind === 'unit') - Number(b.kind === 'unit')));
function spotText(item: number): string {
    const s = state.staged[item];
    const spot = s?.spots[s.at];
    if (!spot) return 'No suitable place nearby, left where it is';
    return `${spot.what}${spot.name && spot.name !== spot.what ? `: ${spot.name}` : ''} · ${spot.metres < 160 ? `${String(Math.round(spot.metres * 0.328) * 10)} ft` : `${(spot.metres / 1609.34).toFixed(1)} mi`} away`;
}
const chosenName = computed(() => state.moving === MIDDLE ? 'the scenario' : placedItems().find((i) => i.item === state.moving)?.label);

/** The unit whose alerts are shown to choose from */
const alerting = ref('');
// Short names for the buttons: three long ones do not fit side by side
const LIVE_LINK = (type: string): Record<string, string> => type.startsWith('uas_') ? { 'link-home': 'Fly home', 'link-hold': 'Hold, then home', 'link-silent': 'Go silent' } : linkKinds(type);
const ordering = ref(''), typedOrder = ref(''), told = reactive({ text: '', bad: false });
function openOrder(uid: string): void {
    ordering.value = ordering.value === uid ? '' : uid;
    alerting.value = '';
    typedOrder.value = '';
    told.text = '';
}
async function give(uid: string, what: Order): Promise<void> {
    const { note, error } = await order(uid, what);
    told.text = error || note;
    told.bad = Boolean(error);
    if (!error) typedOrder.value = '';
}
async function send(uid: string): Promise<void> {
    const what = parseOrder(typedOrder.value);
    if ('error' in what) {
        told.text = what.error;
        told.bad = true;
        return;
    }
    await give(uid, what);
}
function press(uid: string, kind: string): void {
    alerting.value = '';
    void alert(uid, kind);
}
const file = useTemplateRef<HTMLInputElement>('file');
async function opened(e: Event): Promise<void> {
    const field = e.target as HTMLInputElement, given = field.files?.[0];
    if (given) await openFile(given);
    field.value = '';       // the same file can be chosen again
}
const erasing = ref('');
function erase(id: string): void {
    if (erasing.value !== id) { erasing.value = id; return; }
    erasing.value = '';
    remove(id);
    void pick('');
}

watch(() => state.step, () => { body.value?.scrollTo(0, 0); });

function close(): void {
    void router.push('/');
}
function cancel(): void {
    reset();
    close();
}

onMounted(() => {
    void loadScenarios().then(loadMine);
    panelOpen(true);
});
onUnmounted(() => { panelOpen(false); });
</script>
